import * as Y from 'yjs'
import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'
import { project } from '../boards/canvas-model.ts'
import { restoreCanvas } from '../boards/canvas-store.ts'

export const objectId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' }
export const maxSelection = 16
const maxObjects = 24
const maxObjectText = 280
const maxTextBytes = 4500
export const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
export const object = (properties: Record<string, unknown>) => ({
  type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
})
export const summarySchema = object({
  summary: text(1200),
  source_ids: { type: 'array', maxItems: maxObjects, uniqueItems: true, items: objectId },
})

// Future proposal contract only. No worker, route, or canvas mutation accepts these operations.
export const proposedEditsSchema = object({
  version: { const: 1 },
  operations: { type: 'array', minItems: 1, maxItems: 10, items: { oneOf: [
    object({ op: { const: 'create_note' }, text: text(1000) }),
    object({ op: { const: 'update_text' }, object_id: objectId, expected_text: { type: 'string', maxLength: 1000 }, text: text(1000) }),
  ] } },
})

export type Context = {
  scope: 'board' | 'selection' | 'prompt'
  prompt?: string
  objects: { id: string; type: string; text: string }[]
  omitted: number
  shortened: number
}
export type Summary = { summary: string; source_ids: string[] }
export type JobKind = 'summary' | 'cluster' | 'diagram'
export type Theme = { label: string; note_ids: string[] }
export type Projected = ReturnType<typeof project>[number] & Record<string, unknown>
export const clusterSchema = object({
  themes: { type: 'array', minItems: 1, maxItems: maxSelection, items: object({
    label: text(64),
    note_ids: { type: 'array', minItems: 1, maxItems: maxSelection, uniqueItems: true, items: objectId },
  }) },
})

export function sourceVersion(items: Projected[]) {
  return createHash('sha256').update(JSON.stringify(items.map(item =>
    Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))))).digest('hex')
}

export function validateClusters(value: unknown, ids: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1) return null
  const { themes } = value as { themes?: unknown }
  if (!Array.isArray(themes) || themes.length < 1 || themes.length > ids.length) return null
  const remaining = new Set(ids)
  const labels = new Set<string>()
  const validated: Theme[] = []
  for (const theme of themes) {
    if (!theme || typeof theme !== 'object' || Array.isArray(theme) || Object.keys(theme).length !== 2
      || typeof theme.label !== 'string' || !Array.isArray(theme.note_ids) || !theme.note_ids.length || theme.note_ids.length > ids.length) return null
    const label = theme.label.trim()
    const normalized = label.normalize('NFKC').toLowerCase()
    if (!label || label.length > 64 || /[\p{Cc}\p{Cf}]/u.test(label) || labels.has(normalized)) return null
    labels.add(normalized)
    for (const id of theme.note_ids) if (typeof id !== 'string' || !remaining.delete(id)) return null
    validated.push({ label, note_ids: [...theme.note_ids].sort() })
  }
  return remaining.size ? null : { themes: validated.sort((a, b) => a.note_ids[0].localeCompare(b.note_ids[0])) }
}

export async function extractClusterContext(client: PoolClient, boardId: string, ids: string[]) {
  const doc = new Y.Doc()
  try {
    await restoreCanvas(client, boardId, doc)
    const selected = new Set(ids)
    const notes = project(doc).filter(item => selected.has(item.id))
    if (notes.length !== ids.length) return { error: 'selection_changed' } as const
    if (notes.some(note => note.type !== 'sticky' || !note.text.trim())) return { error: 'select_sticky_notes' } as const
    if (notes.some(note => Array.from(note.text).length > 600) ||
      notes.reduce((bytes, note) => bytes + Buffer.byteLength(JSON.stringify(note.text)), 0) > maxTextBytes) {
      return { error: 'selection_too_large' } as const
    }
    const context: Context = { scope: 'selection', omitted: 0, shortened: 0,
      objects: notes.map(({ id, type, text }) => ({ id, type, text })) }
    return { context, version: sourceVersion(notes) }
  } finally { doc.destroy() }
}

export async function extractContext(client: PoolClient, boardId: string, selectedIds: string[]): Promise<Context | null> {
  const doc = new Y.Doc()
  try {
    await restoreCanvas(client, boardId, doc)
    const all = project(doc)
    const selected = new Set(selectedIds)
    const scoped = selected.size ? all.filter(item => selected.has(item.id)) : all
    if (selected.size && scoped.length !== selected.size) return null
    const relevant = scoped.filter(item => item.text.trim())
    const objects: Context['objects'] = []
    let bytesLeft = maxTextBytes
    let shortened = 0
    for (const { id, type, text } of relevant.slice(0, maxObjects)) {
      const original = text.trim()
      let excerpt = '', count = 0
      for (const char of original) {
        const size = Buffer.byteLength(char)
        if (count >= maxObjectText || size > bytesLeft) break
        excerpt += char
        count++
        bytesLeft -= size
      }
      if (!excerpt) break
      if (excerpt !== original) shortened++
      objects.push({ id, type, text: excerpt })
    }
    return { scope: selected.size ? 'selection' : 'board', objects, omitted: scoped.length - objects.length, shortened }
  } finally { doc.destroy() }
}

export function validateSummary(value: unknown, context: Context): Summary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (Object.keys(v).length !== 2 || !Object.hasOwn(v, 'summary') || !Object.hasOwn(v, 'source_ids')
    || typeof v.summary !== 'string' || !v.summary.trim() || v.summary.length > 1200
    || !Array.isArray(v.source_ids) || v.source_ids.length > context.objects.length
    || new Set(v.source_ids).size !== v.source_ids.length) return null
  const ids = new Set(context.objects.map(item => item.id))
  if (!v.source_ids.every(id => typeof id === 'string' && ids.has(id))) return null
  return { summary: v.summary.trim(), source_ids: v.source_ids }
}
