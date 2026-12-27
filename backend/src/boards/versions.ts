import { isDeepStrictEqual } from 'node:util'
import type { PoolClient } from 'pg'
import * as Y from 'yjs'
import { CanvasError, createObject, objectsOf, patchObject, project } from './canvas-model.ts'

const columns = 'id, label, kind, created_at'

export async function listVersions(client: PoolClient, boardId: string) {
  const { rows } = await client.query(`SELECT ${columns} FROM board_versions
    WHERE board_id = $1 ORDER BY created_at DESC, id DESC`, [boardId])
  return { versions: rows }
}

export async function saveVersion(client: PoolClient, doc: Y.Doc, boardId: string, actor: string, label: string,
  kind: 'manual' | 'before_restore') {
  const { rows: [version] } = await client.query(`INSERT INTO board_versions (board_id, label, kind, actor_id, snapshot)
    VALUES ($1, $2, $3, $4, $5) RETURNING ${columns}`, [boardId, label, kind, actor, Buffer.from(Y.encodeStateAsUpdate(doc))])
  await client.query(`DELETE FROM board_versions WHERE board_id = $1 AND kind = $2 AND id NOT IN
    (SELECT id FROM board_versions WHERE board_id = $1 AND kind = $2 ORDER BY created_at DESC, id DESC LIMIT $3)`,
  [boardId, kind, kind === 'manual' ? 50 : 20])
  return { version }
}

export async function restoreVersion(client: PoolClient, doc: Y.Doc, boardId: string, actor: string, versionId: string) {
  const { rows: [version] } = await client.query<{ snapshot: Buffer }>(`SELECT snapshot FROM board_versions
    WHERE board_id = $1 AND id = $2`, [boardId, versionId])
  if (!version) throw new CanvasError(404)
  const historical = new Y.Doc()
  try {
    Y.applyUpdate(historical, version.snapshot)
    const target = new Map(project(historical).map(({ id, ...fields }) => [id, fields]))
    const current = new Map(project(doc).map(({ id, ...fields }) => [id, fields]))
    if (isDeepStrictEqual(target, current)) return { restored: false }
    await saveVersion(client, doc, boardId, actor, 'Before restore', 'before_restore')
    const objects = objectsOf(doc)
    doc.transact(() => {
      for (const id of current.keys()) if (!target.has(id)) objects.delete(id)
      for (const [id, fields] of target) {
        const before = current.get(id)
        if (!before || before.type !== fields.type) {
          createObject(doc, id, fields)
          continue
        }
        const record = objects.get(id)!
        for (const key of Object.keys(before)) if (!Object.hasOwn(fields, key)) record.delete(key)
        const changes = Object.fromEntries(Object.entries(fields).filter(([key, value]) => !isDeepStrictEqual(before[key], value)))
        if (Object.keys(changes).length) patchObject(doc, id, changes)
      }
    })
    return { restored: true }
  } finally { historical.destroy() }
}
