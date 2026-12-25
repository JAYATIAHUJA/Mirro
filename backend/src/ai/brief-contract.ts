import { object, objectId, text, type Context } from './contracts.ts'

export const briefSections = ['executive_summary', 'themes', 'decisions', 'open_questions', 'action_items'] as const
const citation = object({ object_id: objectId, quote: text(240) })
const evidence = { type: 'array', minItems: 1, maxItems: 3, items: citation }
const claim = object({ text: text(260), evidence })
const optional = (length: number) => ({ type: ['string', 'null'], maxLength: length })
const items = (schema: object, maxItems = 4) => ({ type: 'array', maxItems, items: schema })
export const briefSchema = object({
  executive_summary: { ...items(claim, 3), minItems: 1 },
  themes: items(claim),
  decisions: items(claim),
  open_questions: items(claim),
  action_items: items(object({ text: text(260), evidence, owner: optional(80), deadline: optional(80) })),
})

export type Citation = { object_id: string; quote: string }
export type Claim = { text: string; evidence: Citation[] }
export type Action = Claim & { owner: string | null; deadline: string | null }
export type Brief = Record<Exclude<typeof briefSections[number], 'action_items'>, Claim[]> & { action_items: Action[] }
function hasKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}
const shortText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && Boolean(value.trim())
const labels = 'decision|decided|agreed|action(?: item)?|next step|commitment|owner|assignee|assigned to|deadline|due(?: date)?|open question|theme'
const label = new RegExp(`^(${labels})\\s*:\\s*(.*)$`, 'iu')
const separator = new RegExp(`[;\\r\\n]+|(?<=[.!?])\\s+(?=(?:${labels})\\s*:)`, 'giu')
const decisions = /^(decision|decided|agreed)$/
const actions = /^(action(?: item)?|next step|commitment)$/
const owners = /^(owner|assignee|assigned to)$/
const deadlines = /^(deadline|due(?: date)?)$/
const withoutPeriod = (value: string) => value.replace(/\.$/, '')

function supports(source: Context['objects'][number], quote: string, line: string, action?: { owner: unknown; deadline: unknown }) {
  // Parse the source, not the quote: a quote could stop partway through an assignment.
  const segments = source.text.split(separator).map(raw => raw.trim())
  if (source.truncated) segments.pop()
  let cursor = 0
  const entries = segments.map(raw => {
    const start = source.text.indexOf(raw, cursor)
    cursor = start + raw.length
    const [, key = '', value = ''] = label.exec(raw) ?? []
    return { start, end: cursor, key: key.toLowerCase(), value }
  })
  for (let at = source.text.indexOf(quote); at >= 0; at = source.text.indexOf(quote, at + 1)) {
    const covered = (entry: typeof entries[number]) => entry.start >= at && entry.end <= at + quote.length
    if (entries.some((entry, i) => {
      if (!(action ? actions : decisions).test(entry.key) || !covered(entry) ||
        (line !== entry.value && line !== withoutPeriod(entry.value))) return false
      if (!action) return true
      const metadata: typeof entries = []
      for (const field of entries.slice(i + 1)) {
        if (!(owners.test(field.key) || deadlines.test(field.key))) break
        metadata.push(field)
      }
      const fieldMatches = (value: unknown, keys: RegExp) => {
        if (value === null) return true
        if (!shortText(value, 80)) return false
        const fields = metadata.filter(field => keys.test(field.key))
        return fields.length === 1 && covered(fields[0]) &&
          (value.trim() === fields[0].value || value.trim() === withoutPeriod(fields[0].value))
      }
      return fieldMatches(action.owner, owners) && fieldMatches(action.deadline, deadlines)
    })) return true
  }
  return false
}

export function validateBrief(value: unknown, context: Context): Brief | null {
  if (!hasKeys(value, [...briefSections])) return null
  const sources = new Map(context.objects.map(item => [item.id, item]))
  const brief: Brief = { executive_summary: [], themes: [], decisions: [], open_questions: [], action_items: [] }
  for (const section of briefSections) {
    const rows = value[section]
    const action = section === 'action_items'
    if (!Array.isArray(rows) || (section === 'executive_summary' ? rows.length < 1 || rows.length > 3 : rows.length > 4)) return null
    for (const row of rows) {
      if (!hasKeys(row, action ? ['text', 'evidence', 'owner', 'deadline'] : ['text', 'evidence'])
        || !shortText(row.text, 260) || !Array.isArray(row.evidence) || !row.evidence.length || row.evidence.length > 3) return null
      const line = row.text.trim()
      const valid: Citation[] = []
      for (const cite of row.evidence) {
        if (!hasKeys(cite, ['object_id', 'quote']) || typeof cite.object_id !== 'string' || !shortText(cite.quote, 240)) return null
        const quote = cite.quote.trim()
        if (quote.length < 3 || !sources.get(cite.object_id)?.text.includes(quote) ||
          valid.some(item => item.object_id === cite.object_id && item.quote === quote)) return null
        valid.push({ object_id: cite.object_id, quote })
      }
      if (action) {
        // Require verbatim action wording and explicit metadata together in the same excerpt.
        if (!valid.some(cite => supports(sources.get(cite.object_id)!, cite.quote, line, { owner: row.owner, deadline: row.deadline }))) return null
        brief.action_items.push({ text: line, evidence: valid,
          owner: typeof row.owner === 'string' ? row.owner.trim() : null,
          deadline: typeof row.deadline === 'string' ? row.deadline.trim() : null })
      } else {
        // Decisions must quote wording actually recorded; the UI still labels the result a draft.
        if (section === 'decisions' && !valid.some(cite => supports(sources.get(cite.object_id)!, cite.quote, line))) return null
        brief[section].push({ text: line, evidence: valid })
      }
    }
  }
  return brief
}
