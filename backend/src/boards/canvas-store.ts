import type { Pool, PoolClient } from 'pg'
import * as Y from 'yjs'
import { sessionDigest, sessionUser } from '../auth/sessions.ts'
import { allows, type BoardAction, type BoardRole } from './access.ts'
import { CanvasError, objectsOf, project } from './canvas-model.ts'

type Head = { snapshot: Buffer | null; covered_seq: string; next_seq: string }
const compactAfter = 64n
const maxStateBytes = 8 * 1024 * 1024

export async function canvasRole(db: Pool, boardId: string, token: string | undefined) {
  const digest = sessionDigest(token)
  if (!digest) return undefined
  const { rows: [access] } = await db.query<{ role: BoardRole }>(`
    SELECT CASE WHEN w.owner_id = s.user_id THEN 'owner' ELSE g.role END AS role
    FROM sessions s JOIN boards b ON b.id = $1 JOIN workspaces w ON w.id = b.workspace_id
    LEFT JOIN board_grants g ON g.board_id = b.id AND g.user_id = s.user_id
    WHERE s.token_digest = $2 AND s.expires_at > clock_timestamp()
      AND (w.owner_id = s.user_id OR g.user_id IS NOT NULL)
  `, [boardId, digest])
  return access?.role
}

export async function lockBoardAccess(db: PoolClient, id: string, token: string | undefined, action: BoardAction) {
  const user = await sessionUser(db, token, true)
  if (!user) throw new CanvasError(401)
  const { rows: [board] } = await db.query<{ owner_id: string }>(`
    SELECT w.owner_id FROM boards b JOIN workspaces w ON w.id = b.workspace_id
    WHERE b.id = $1 FOR UPDATE OF b
  `, [id])
  if (!board) throw new CanvasError(404)
  const role = board.owner_id === user.id ? 'owner' : (await db.query<{ role: BoardRole }>(`
    SELECT role FROM board_grants WHERE board_id = $1 AND user_id = $2 FOR SHARE
  `, [id, user.id])).rows[0]?.role
  if (!role) throw new CanvasError(404)
  if (!allows(role, action)) throw new CanvasError(403)
  return { userId: user.id, role }
}

type Cached = { doc: Y.Doc; seq: bigint }

export async function restoreCanvas(client: PoolClient, id: string, doc: Y.Doc, after = 0n) {
  objectsOf(doc)
  const { rows: [head] } = await client.query<Head>(`SELECT CASE WHEN covered_seq > $2 THEN snapshot END AS snapshot,
    covered_seq, next_seq FROM board_documents WHERE board_id = $1`, [id, after.toString()])
  if (!head) return 0n
  const latest = BigInt(head.next_seq) - 1n
  if (after >= latest) return latest
  const updates: Uint8Array[] = []
  if (head.snapshot) {
    updates.push(head.snapshot)
    after = BigInt(head.covered_seq)
  }
  const { rows } = await client.query<{ body: Buffer }>(
    'SELECT body FROM board_updates WHERE board_id = $1 AND seq > $2 ORDER BY seq', [id, after.toString()],
  )
  for (const row of rows) updates.push(row.body)
  if (updates.length) Y.applyUpdate(doc, updates.length === 1 ? updates[0] : Y.mergeUpdates(updates))
  return latest
}

export function createCanvasStore(db: Pool, onFence: (id: string) => void) {
  const queues = new Map<string, Promise<unknown>>()
  const fenced = new Set<string>()
  // Each cached document is a private staging area. A failed transaction evicts
  // it and the next request rebuilds from PostgreSQL, never from the live room.
  const cache = new Map<string, Cached>()
  function forget(id: string) {
    cache.get(id)?.doc.destroy()
    cache.delete(id)
  }
  function remember(id: string, staged: Cached) {
    cache.delete(id)
    cache.set(id, staged)
    for (const old of cache.keys()) {
      if (cache.size <= 16) break
      if (!queues.has(old)) forget(old)
    }
  }

  async function ordered<T>(id: string, step: () => Promise<T>) {
    const result = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(() => {
      if (fenced.has(id)) throw new CanvasError(503)
      return step()
    })
    queues.set(id, result)
    try { return await result } finally {
      if (queues.get(id) === result) queues.delete(id)
    }
  }

  function fence(id: string) {
    fenced.add(id)
    onFence(id)
  }

  async function load(id: string, doc: Y.Doc, after = 0n) {
    const client = await db.connect()
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const seq = await restoreCanvas(client, id, doc, after)
      await client.query('COMMIT')
      client.release()
      return seq
    } catch (error) {
      client.release(true)
      throw error
    }
  }

  async function run<T>(id: string, token: string | undefined, action: 'read' | 'editCanvas' | 'manage',
    step: (doc: Y.Doc, client: PoolClient, actor: string) => T | Promise<T>,
    publish?: (bytes: Uint8Array, doc: Y.Doc, previous: bigint, next: bigint) => void) {
    return ordered(id, async () => {
      const client = await db.connect()
      let staged: Cached | undefined
      const updates: Uint8Array[] = []
      const track = (bytes: Uint8Array) => updates.push(bytes)
      let discard = false
      let committing = false
      let committed = false
      try {
        await client.query('BEGIN')
        await client.query('SET LOCAL synchronous_commit = on')
        const { userId } = await lockBoardAccess(client, id, token, action)
        staged = cache.get(id) ?? { doc: new Y.Doc(), seq: 0n }
        const { doc } = staged
        staged.seq = await restoreCanvas(client, id, doc, staged.seq)
        const previous = staged.seq
        doc.on('update', track)
        const result = await step(doc, client, userId)
        let bytes: Uint8Array | undefined
        if (action !== 'read') {
          project(doc)
          if (updates.length) {
            const state = Y.encodeStateAsUpdate(doc)
            if (state.byteLength > maxStateBytes) throw new CanvasError(413)
            bytes = Y.mergeUpdates(updates)
            await client.query('INSERT INTO board_documents (board_id) VALUES ($1) ON CONFLICT DO NOTHING', [id])
            const { rows: [head] } = await client.query<{ seq: string; covered_seq: string }>(`
              UPDATE board_documents SET next_seq = next_seq + 1 WHERE board_id = $1
              RETURNING next_seq - 1 AS seq, covered_seq
            `, [id])
            await client.query('INSERT INTO board_updates (board_id, seq, body) VALUES ($1, $2, $3)', [id, head.seq, Buffer.from(bytes)])
            if (BigInt(head.seq) - BigInt(head.covered_seq) >= compactAfter) {
              await client.query('UPDATE board_documents SET snapshot = $2, covered_seq = $3 WHERE board_id = $1', [id, Buffer.from(state), head.seq])
              await client.query(`INSERT INTO board_versions (board_id, label, snapshot, kind)
                VALUES ($1, 'Automatic checkpoint', $2, 'automatic')`, [id, Buffer.from(state)])
              await client.query(`DELETE FROM board_versions WHERE board_id = $1 AND kind = 'automatic' AND id NOT IN
                (SELECT id FROM board_versions WHERE board_id = $1 AND kind = 'automatic' ORDER BY created_at DESC, id DESC LIMIT 30)`, [id])
              await client.query('DELETE FROM board_updates WHERE board_id = $1 AND seq <= $2', [id, head.seq])
            }
            staged.seq = BigInt(head.seq)
          }
        }
        committing = Boolean(bytes)
        await client.query('COMMIT')
        committed = true
        remember(id, staged)
        if (bytes) publish?.(bytes, doc, previous, staged.seq)
        return result
      } catch (error) {
        if (staged) {
          if (cache.has(id)) forget(id)
          else staged.doc.destroy()
        }
        if (committing) fence(id)
        if (!committed) {
          try { await client.query('ROLLBACK') } catch { discard = true }
        }
        throw error
      } finally {
        staged?.doc.off('update', track)
        client.release(discard)
      }
    })
  }

  return { load, run, ordered, fenced: (id: string) => fenced.has(id), destroy: () => { for (const id of cache.keys()) forget(id) } }
}
