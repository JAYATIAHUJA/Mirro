import type { Context, JobKind } from './contracts.ts'
import { validateBrief, type Action, type Brief, type Claim } from './brief-contract.ts'
import type { AiProvider } from './provider.ts'

// Deterministic facilitator used when no language model is configured. It returns the
// same contracts as the model so every result goes through the worker's validators.

const stopwords = new Set(('the a an and or to of in on for with is are was were be been it its this that these those we our us ' +
  'you your they them their i my me too very not no at by from as but so all more less can could should would will need needs ' +
  'about into than then just also has have had do does did up out over how what when why who get got one two lot lots really ' +
  'much many some any each other still again day days team there here which while after before because only even make made ' +
  'went well want wants like via per new').split(' '))

function stem(word: string) {
  let w = word
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3)
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2)
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  return w
}

function words(text: string) {
  const found = new Map<string, string>()
  for (const raw of text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? []) {
    const word = raw.replace(/'s$/, '')
    if (word.length < 3 || stopwords.has(word) || /^\d+$/.test(word)) continue
    const key = stem(word)
    if (!found.has(key)) found.set(key, word)
  }
  return found
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

type Note = { id: string; text: string }
export function clusterNotes(notes: Note[]) {
  const terms = new Map(notes.map(note => [note.id, words(note.text)]))
  const surface = new Map<string, Map<string, number>>()
  const frequency = new Map<string, number>()
  for (const found of terms.values()) for (const [key, word] of found) {
    frequency.set(key, (frequency.get(key) ?? 0) + 1)
    const forms = surface.get(key) ?? new Map<string, number>()
    forms.set(word, (forms.get(word) ?? 0) + 1)
    surface.set(key, forms)
  }
  const form = (key: string) => [...surface.get(key)!].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]
  const remaining = new Set(notes.map(note => note.id))
  const themes: { label: string; note_ids: string[] }[] = []
  const labels = new Set<string>()
  const candidates = [...frequency].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  for (const [key] of candidates) {
    const members = notes.filter(note => remaining.has(note.id) && terms.get(note.id)!.has(key))
    if (members.length < 2) continue
    const shared = [...frequency.keys()].filter(other => other !== key &&
      members.every(note => terms.get(note.id)!.has(other))).sort()
    let label = capitalize(shared.length ? `${form(key)} ${form(shared[0])}` : form(key)).slice(0, 64)
    for (let n = 2; labels.has(label.toLowerCase()); n++) label = `${label.slice(0, 60)} ${n}`
    labels.add(label.toLowerCase())
    for (const note of members) remaining.delete(note.id)
    themes.push({ label, note_ids: members.map(note => note.id) })
  }
  if (remaining.size) {
    let label = themes.length ? 'Other ideas' : 'Ideas'
    for (let n = 2; labels.has(label.toLowerCase()); n++) label = `Other ideas ${n}`
    themes.push({ label, note_ids: [...remaining] })
  }
  return { themes }
}

const storeWords = /\b(db|database|postgres\w*|mysql|sql|mongo\w*|dynamo\w*|redis|cache|store|storage|s3|bucket|queue|kafka|warehouse)\b/i
const personWords = /\b(user|users|customer|customers|admin|actor|person|people)\b/i
const relation = /^(.*?)\s+(sends?(?:\s+\w+)?\s+to|calls|writes\s+to|reads\s+from|talks\s+to|connects\s+to|uses|stores\s+(?:\w+\s+)?in|publishes\s+to|subscribes\s+to|forwards\s+to|queries|pushes\s+to|pulls\s+from|depends\s+on|routes\s+to|goes\s+to|feeds|triggers|notifies|requests|returns\s+to|hits|invokes)\s+(.+)$/i

function cleanLabel(value: string) {
  return capitalize(value.replace(/[<>\p{Cc}\p{Cf}]/gu, ' ').replace(/^\s*(?:the|a|an|then|and)\s+/i, '')
    .replace(/[\s.,;:!?]+$/, '').replace(/\s+/g, ' ').trim()).slice(0, 72).trim()
}

export function textToDiagram(prompt: string) {
  const nodes: { id: string; label: string; shape: 'rect' | 'ellipse' | 'sticky' }[] = []
  const edges: { from: string; to: string; label: string }[] = []
  const index = new Map<string, string>()
  const node = (raw: string) => {
    const label = cleanLabel(raw)
    if (!label) return undefined
    const key = label.toLowerCase()
    const known = index.get(key)
    if (known) return known
    if (nodes.length >= 18) return undefined
    const id = `n${nodes.length + 1}`
    index.set(key, id)
    nodes.push({ id, label, shape: storeWords.test(label) ? 'ellipse' : personWords.test(label) ? 'sticky' : 'rect' })
    return id
  }
  const edge = (from: string | undefined, to: string | undefined, label = '') => {
    if (!from || !to || from === to || edges.length >= 36 || edges.some(e => e.from === from && e.to === to)) return
    edges.push({ from, to, label: label.replace(/[<>\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 48) })
  }
  const text = prompt.replace(/\u2192|=>|-->|—>/g, '->')
  const statements = text.split(/\r?\n|;|(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean)
  if (text.includes('->')) {
    for (const statement of statements) {
      const parts = statement.split('->').map(part => part.trim()).filter(Boolean)
      for (let i = 1; i < parts.length; i++) edge(node(parts[i - 1]), node(parts[i]))
      if (parts.length === 1) node(parts[0])
    }
  } else {
    let previous: string | undefined
    const steps: string[] = []
    for (const statement of statements) {
      for (const clause of statement.split(/,\s*(?:and\s+)?then\s+|\s+and\s+then\s+|,\s*then\s+/i)) {
        const match = relation.exec(clause.trim())
        if (match) {
          const source = node(match[1])
          const verb = match[2].toLowerCase().replace(/\s+(to|from|in|on)$/, '')
          for (const target of match[3].split(/,\s*|\s+and\s+/)) edge(source, node(target), verb)
          previous = undefined
        } else steps.push(...clause.split(/,\s*/))
      }
    }
    for (const step of steps) {
      const id = node(step)
      edge(previous, id)
      previous = id ?? previous
    }
  }
  if (!nodes.length) node(prompt.slice(0, 72) || 'Idea')
  const title = cleanLabel(prompt.split(/[.\n]/)[0] ?? '').slice(0, 64) || 'Diagram'
  return { title, nodes, edges }
}

const checks: [RegExp, string][] = [
  [/\b(db|database|postgres\w*|mysql|sql server|mongo\w*|dynamo\w*|orders? (?:db|database|store))\b/i,
    'Is this database a single point of failure? Consider a replica with automated failover, tested backups, and connection pooling so an API traffic spike cannot exhaust connections.'],
  [/\b(payments?|stripe|paypal|third[- ]party|provider|external|partner|vendor)\b/i,
    'Calls to this external dependency need timeouts, retries with idempotency keys, and a circuit breaker. What does the user see while it is slow or down?'],
  [/\b(queue|kafka|rabbit\w*|sqs|pub\/?sub|stream|event bus)\b/i,
    'How are poison messages handled? Consider a retry limit, a dead-letter queue, idempotent consumers, and an alert on consumer lag.'],
  [/\b(cache|redis|memcache\w*|cdn)\b/i,
    'What is the invalidation strategy? Define TTLs, protect the origin from a cache-miss stampede, and confirm the cache is never the only copy of data.'],
  [/\b(auth\w*|login|identity|sso|oauth|token)\b/i,
    'How are sessions revoked and tokens rotated? Consider short-lived tokens, rate limits on sign-in, and audit logging.'],
  [/\b(worker|job|cron|batch|scheduler)\b/i,
    'Are these jobs idempotent and safe to retry? Consider leases or locks so two workers never process the same job, plus visibility into failures.'],
  [/\b(storage|s3|bucket|blob|files?|uploads?)\b/i,
    'Define lifecycle and access rules for stored files: encryption at rest, signed URLs, size limits, and malware scanning for uploads.'],
  [/\b(api|service|server|backend|gateway|app|microservice)\b/i,
    'Can this service scale horizontally? Keep it stateless behind a load balancer, add health checks and request timeouts, and rate-limit callers.'],
  [/\b(client|web|mobile|browser|frontend|ui)\b/i,
    'How does this client behave on slow or failed requests? Consider retries with backoff, optimistic updates that can roll back, and clear error states.'],
]

export function critiqueDesign(context: Context) {
  const findings: { object_id: string; comment: string }[] = []
  const used = new Set<number>()
  const board = context.objects.map(item => item.text).join('\n')
  const observable = /\b(monitor\w*|metrics|logging|logs|tracing|observability|alert\w*)\b/i.test(board)
  for (const item of context.objects) {
    if (findings.length >= 6 || item.type === 'connector') continue
    const rule = checks.findIndex(([pattern], i) => !used.has(i) && pattern.test(item.text))
    if (rule < 0) continue
    used.add(rule)
    let comment = `Rule-based check: ${checks[rule][1]}`
    if (!observable && rule === checks.length - 2) comment += ' No monitoring appears on the board; how would you detect failures here?'
    findings.push({ object_id: item.id, comment: comment.slice(0, 600) })
  }
  return { findings }
}

const labels = 'decision|decided|agreed|action(?: item)?|next step|commitment|owner|assignee|assigned to|deadline|due(?: date)?|open question|theme'
const label = new RegExp(`^(${labels})\\s*:\\s*(.*)$`, 'iu')
const separator = new RegExp(`[;\\r\\n]+|(?<=[.!?])\\s+(?=(?:${labels})\\s*:)`, 'giu')

function labelled(source: Context['objects'][number]) {
  const segments = source.text.split(separator).map(raw => raw.trim())
  if (source.truncated) segments.pop()
  let cursor = 0
  return segments.map(raw => {
    const start = source.text.indexOf(raw, cursor)
    cursor = start + raw.length
    const [, key = '', value = ''] = label.exec(raw) ?? []
    return { start, end: cursor, key: key.toLowerCase(), value: value.trim() }
  })
}

const quoteOf = (text: string) => {
  const quote = text.trim().slice(0, 200).trim()
  return quote.length >= 3 ? quote : undefined
}

function isValidRow(context: Context, anchor: Claim, section: keyof Brief, row: Claim | Action) {
  const brief = { executive_summary: [anchor], themes: [], decisions: [], open_questions: [], action_items: [], [section]: section === 'executive_summary' ? [anchor, row] : [row] }
  return validateBrief(brief, context) !== null
}

export function briefBoard(context: Context): Brief | null {
  const sources = context.objects.filter(item => item.type !== 'connector' && quoteOf(item.text))
  if (!sources.length) return null
  const cite = (items: typeof sources) => items.slice(0, 3).map(item => ({ object_id: item.id, quote: quoteOf(item.text)! }))
  const counts = new Map<string, number>()
  for (const item of context.objects) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
  const parts = [...counts].map(([type, n]) => `${n} ${type === 'rect' ? 'shape' : type}${n === 1 ? '' : 's'}`).join(', ')
  const anchor: Claim = { text: `The board excerpt covers ${context.objects.length} objects (${parts}).`.slice(0, 260), evidence: cite(sources.slice(0, 1)) }
  const brief: Brief = { executive_summary: [anchor], themes: [], decisions: [], open_questions: [], action_items: [] }
  const add = (section: keyof Brief, row: Claim | Action, limit: number) => {
    if (brief[section].length >= limit || !isValidRow(context, anchor, section, row)) return
    ;(brief[section] as (Claim | Action)[]).push(row)
  }
  const notes = sources.filter(item => item.type !== 'frame')
  const { themes } = clusterNotes(notes.map(({ id, text }) => ({ id, text })))
  const byId = new Map(sources.map(item => [item.id, item]))
  for (const theme of themes.filter(theme => theme.note_ids.length > 1 && !/^(other ideas|ideas)/i.test(theme.label))
    .sort((a, b) => b.note_ids.length - a.note_ids.length)) {
    add('themes', { text: `${theme.label}: ${theme.note_ids.length} related notes.`, evidence: cite(theme.note_ids.map(id => byId.get(id)!)) }, 4)
  }
  for (const source of sources) {
    const entries = labelled(source)
    entries.forEach((entry, i) => {
      if (/^(decision|decided|agreed)$/.test(entry.key) && entry.value) {
        add('decisions', { text: entry.value.slice(0, 260), evidence: [{ object_id: source.id, quote: source.text.slice(entry.start, entry.end) }] }, 4)
      }
      if (/^(action(?: item)?|next step|commitment)$/.test(entry.key) && entry.value) {
        let end = entry.end, owner: string | null = null, deadline: string | null = null
        for (const field of entries.slice(i + 1)) {
          if (/^(owner|assignee|assigned to)$/.test(field.key) && owner === null) owner = field.value || null
          else if (/^(deadline|due(?: date)?)$/.test(field.key) && deadline === null) deadline = field.value || null
          else break
          end = field.end
        }
        const quote = source.text.slice(entry.start, end)
        if (quote.length > 240) return
        const row: Action = { text: entry.value.slice(0, 260), evidence: [{ object_id: source.id, quote }], owner, deadline }
        if (isValidRow(context, anchor, 'action_items', row)) add('action_items', row, 4)
        else add('action_items', { ...row, owner: null, deadline: null }, 4)
      }
    })
    const question = source.text.split(/(?<=[.!?])\s+|\n/).map(part => part.trim()).find(part => part.endsWith('?') && part.length >= 3)
    if (question) add('open_questions', { text: question.slice(0, 260), evidence: [{ object_id: source.id, quote: question.slice(0, 240) }] }, 4)
  }
  if (brief.themes.length) {
    const top = themes.find(theme => brief.themes[0].text.startsWith(`${theme.label}:`))!
    add('executive_summary', { text: `The largest theme is "${top.label}" with ${top.note_ids.length} notes.`, evidence: brief.themes[0].evidence }, 3)
  }
  if (brief.action_items.length || brief.decisions.length) {
    add('executive_summary', { text: `${brief.decisions.length} recorded decision(s) and ${brief.action_items.length} action item(s).`,
      evidence: [...brief.action_items, ...brief.decisions][0].evidence }, 3)
  }
  return brief
}

export function rulesProvider(): AiProvider {
  return {
    async summarize(context: Context, signal: AbortSignal, kind: JobKind = 'summary') {
      signal.throwIfAborted()
      if (kind === 'cluster') return clusterNotes(context.objects)
      if (kind === 'diagram') return textToDiagram(context.prompt ?? '')
      if (kind === 'critique') return critiqueDesign(context)
      if (context.brief_sources) return briefBoard(context)
      const ids = context.objects.filter(item => item.text.trim()).slice(0, 6).map(item => item.id)
      const text = context.objects.filter(item => item.text.trim()).slice(0, 6).map(item => item.text.trim().slice(0, 120)).join('; ')
      return { summary: `Board excerpt of ${context.objects.length} objects: ${text}`.slice(0, 1200), source_ids: ids }
    },
  }
}
