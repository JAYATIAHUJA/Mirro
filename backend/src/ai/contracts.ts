import * as Y from 'yjs'
import type { PoolClient } from 'pg'
import { project } from '../boards/canvas-model.ts'
import { restoreCanvas } from '../boards/canvas-store.ts'

export const objectId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' }
export const maxSelection = 16
const maxObjects = 24
const maxObjectText = 280
const maxTextBytes = 4500
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const object = (properties: Record<string, unknown>) => ({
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
  scope: 'board' | 'selection'
  objects: { id: string; type: string; text: string }[]
  omitted: number
  shortened: number
}
export type Summary = { summary: string; source_ids: string[] }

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
