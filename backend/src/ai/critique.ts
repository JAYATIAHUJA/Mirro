import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import * as Y from 'yjs'
import { CanvasError, project } from '../boards/canvas-model.ts'
import { restoreCanvas } from '../boards/canvas-store.ts'
import { postMessage } from '../discussions/store.ts'
import { object, objectId, text, textVersion, type Context } from './contracts.ts'

const finding = object({ object_id: objectId, comment: text(600) })
export const critiqueSchema = object({
  findings: { type: 'array', maxItems: 6, items: finding },
})
type Finding = { object_id: string; comment: string }

export function validateCritique(raw: unknown, context: Context) {
  if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== 1 || !('findings' in raw)
    || !Array.isArray(raw.findings) || raw.findings.length > 6) return null
  const remaining = new Set(context.objects.map(item => item.id))
  const findings: Finding[] = []
  for (const item of raw.findings) {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 2 || typeof item.object_id !== 'string'
      || !remaining.delete(item.object_id) || typeof item.comment !== 'string' || !item.comment.trim()
      || item.comment.length > 600 || item.comment.includes('\u0000')) return null
    findings.push({ object_id: item.object_id, comment: item.comment.trim() })
  }
  return { findings }
}

export async function postCritique(client: PoolClient, boardId: string, actor: string, id: string) {
  const { rows: [job] } = await client.query<{ application: { threads: string[] } | null
    result: { findings: Finding[] }; source_version: string }>(`
    SELECT application, result, source_version FROM ai_jobs
    WHERE id = $1 AND board_id = $2 AND requester_id = $3 AND kind = 'critique' AND status = 'completed' FOR UPDATE
  `, [id, boardId, actor])
  if (!job) throw new CanvasError(404)
  if (job.application) return { ...job.application, created: false }
  const doc = new Y.Doc()
  try {
    await restoreCanvas(client, boardId, doc)
    const versions = JSON.parse(job.source_version) as Record<string, string>
    const current = new Map(project(doc).map(item => [item.id, textVersion(item.text)]))
    const threads: string[] = []
    for (const item of job.result.findings) {
      if (!current.has(item.object_id) || current.get(item.object_id) !== versions[item.object_id]) throw new CanvasError(409)
      const thread = randomUUID()
      await postMessage(client, boardId, actor, { id: thread, body: `AI design critique: ${item.comment}` }, { objectId: item.object_id })
      threads.push(thread)
    }
    await client.query('UPDATE ai_jobs SET application = $2 WHERE id = $1', [id, { threads }])
    return { threads, created: true }
  } finally { doc.destroy() }
}
