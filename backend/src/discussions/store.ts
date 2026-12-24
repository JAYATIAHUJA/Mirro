import type { Pool, PoolClient } from 'pg'
import * as Y from 'yjs'
import { objectsOf, CanvasError } from '../boards/canvas-model.ts'
import { lockBoardAccess, restoreCanvas } from '../boards/canvas-store.ts'
import type { BoardRole } from '../boards/access.ts'
import { sessionUser } from '../auth/sessions.ts'

const pageSize = 50
type CursorRow = { seq: string }
type Thread = CursorRow & {
  id: string; object_id: string; author_id: string; created_at: Date
  resolved_at: Date | null; resolved_by: string | null
}
type Message = CursorRow & {
  id: string; thread_id: string; author_id: string; body: string; created_at: Date; mention_ids: string[]
}
export interface MessageInput { id: string; body: string; mention_ids?: string[] }

export async function transaction<T>(pool: Pool, work: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect()
  let discard = false
  try {
    await db.query('BEGIN')
    await db.query('SET LOCAL synchronous_commit = on')
    const result = await work(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    try { await db.query('ROLLBACK') } catch { discard = true }
    throw error
  } finally {
    db.release(discard)
  }
}

function page<T extends CursorRow>(rows: T[]) {
  const items = rows.slice(0, pageSize)
  const next_before = rows.length > pageSize ? items.at(-1)!.seq : null
  return { items: items.map(({ seq: _seq, ...item }) => item), next_before }
}

async function threadFor(db: PoolClient, boardId: string, threadId: string) {
  const { rows: [thread] } = await db.query<Thread>(
    'SELECT id, seq, object_id, author_id, created_at, resolved_at, resolved_by FROM discussion_threads WHERE board_id = $1 AND id = $2',
    [boardId, threadId],
  )
  if (!thread) throw new CanvasError(404)
  return thread
}

async function attachedObjects(db: PoolClient, boardId: string) {
  const doc = new Y.Doc()
  try {
    await restoreCanvas(db, boardId, doc)
    return new Set(objectsOf(doc).keys())
  } finally {
    doc.destroy()
  }
}

const messageSelect = `
  SELECT m.id, m.seq, m.thread_id, m.author_id, m.body, m.created_at,
    ARRAY(SELECT user_id FROM discussion_mentions WHERE board_id = m.board_id AND message_id = m.id ORDER BY user_id) AS mention_ids
  FROM discussion_messages m
  WHERE m.board_id = $1
`

const boardMembers = `
  SELECT w.owner_id AS id FROM boards b JOIN workspaces w ON w.id = b.workspace_id WHERE b.id = $1
  UNION ALL SELECT user_id FROM board_grants WHERE board_id = $1
`

export async function threads(db: PoolClient, boardId: string, before?: string) {
  const { rows } = await db.query<Thread>(`
    SELECT id, seq, object_id, author_id, created_at, resolved_at, resolved_by FROM discussion_threads
    WHERE board_id = $1 AND ($2::bigint IS NULL OR seq < $2) ORDER BY seq DESC LIMIT $3
  `, [boardId, before ?? null, pageSize + 1])
  const existing = rows.length ? await attachedObjects(db, boardId) : new Set()
  const result = page(rows)
  return { threads: result.items.map(item => ({ ...item, object_deleted: !existing.has(item.object_id) })), next_before: result.next_before }
}

export async function threadDetail(db: PoolClient, boardId: string, threadId: string, before?: string) {
  const { seq: _seq, ...thread } = await threadFor(db, boardId, threadId)
  const existing = await attachedObjects(db, boardId)
  const { rows } = await db.query<Message>(`
    ${messageSelect} AND m.thread_id = $2 AND ($3::bigint IS NULL OR m.seq < $3)
    ORDER BY m.seq DESC LIMIT $4
  `, [boardId, threadId, before ?? null, pageSize + 1])
  const result = page(rows)
  return { thread: { ...thread, object_deleted: !existing.has(thread.object_id) },
    messages: result.items.reverse(), next_before: result.next_before }
}

export async function postMessage(db: PoolClient, boardId: string, actor: string, input: MessageInput,
  target: { objectId: string } | { threadId: string }) {
  const startsThread = 'objectId' in target
  const id = input.id
  const threadId = startsThread ? id : target.threadId
  const body = input.body.trim()
  if (!body || body.includes('\u0000')) throw new CanvasError(400)
  const mentions = [...new Set(input.mention_ids ?? [])].sort()
  const { rows: [prior] } = await db.query<Message>(`${messageSelect} AND m.id = $2`, [boardId, id])
  if (prior) {
    if (prior.thread_id !== threadId || prior.author_id !== actor || prior.body !== body
      || prior.mention_ids.join(',') !== mentions.join(',') || (prior.id === prior.thread_id) !== startsThread
      || (startsThread && (await threadFor(db, boardId, threadId)).object_id !== target.objectId)) throw new CanvasError(409)
    return false
  }
  if (startsThread) {
    if (!(await attachedObjects(db, boardId)).has(target.objectId)) throw new CanvasError(404)
    await db.query('INSERT INTO discussion_threads (board_id,id,object_id,author_id) VALUES ($1,$2,$3,$4)',
      [boardId, id, target.objectId, actor])
  } else if ((await threadFor(db, boardId, threadId)).resolved_at) {
    throw new CanvasError(409)
  }
  if (mentions.length) {
    const found = await db.query(`SELECT id FROM (${boardMembers}) AS members WHERE id = ANY($2::uuid[])`, [boardId, mentions])
    if (found.rowCount !== mentions.length) throw new CanvasError(400)
  }
  await db.query('INSERT INTO discussion_messages (board_id,id,thread_id,author_id,body) VALUES ($1,$2,$3,$4,$5)',
    [boardId, id, threadId, actor, body])
  if (mentions.length) {
    await db.query('INSERT INTO discussion_mentions (board_id,message_id,user_id) SELECT $1,$2,unnest($3::uuid[])',
      [boardId, id, mentions])
  }
  await db.query(`
    WITH members AS (${boardMembers}),
      participants AS (
        SELECT DISTINCT author_id AS id FROM discussion_messages WHERE board_id = $1 AND thread_id = $3
      )
    INSERT INTO discussion_notifications (board_id,message_id,user_id,kind)
    SELECT $1,$2,id,CASE WHEN id = ANY($5::uuid[]) THEN 'mention' ELSE 'reply' END
    FROM members WHERE id <> $4 AND (id = ANY($5::uuid[]) OR id IN (SELECT id FROM participants))
  `, [boardId, id, threadId, actor, mentions])
  return true
}

export async function setResolved(db: PoolClient, boardId: string, threadId: string, actor: string, role: BoardRole, resolved: boolean) {
  const thread = await threadFor(db, boardId, threadId)
  if (role === 'commenter' && thread.author_id !== actor) throw new CanvasError(403)
  if (Boolean(thread.resolved_at) !== resolved) {
    await db.query(`
      UPDATE discussion_threads SET
        resolved_at = CASE WHEN $3 THEN clock_timestamp() ELSE NULL END,
        resolved_by = CASE WHEN $3 THEN $4::uuid ELSE NULL END
      WHERE board_id = $1 AND id = $2
    `, [boardId, threadId, resolved, actor])
  }
}

const visibleNotification = `
  n.user_id = $1 AND EXISTS (
    SELECT FROM boards b JOIN workspaces w ON w.id = b.workspace_id
    WHERE b.id = n.board_id AND (w.owner_id = $1 OR EXISTS (
      SELECT FROM board_grants g WHERE g.board_id = b.id AND g.user_id = $1
    ))
  )
`

async function inboxUser(db: PoolClient, token: string | undefined) {
  const user = await sessionUser(db, token, true)
  if (!user) throw new CanvasError(401)
  return user.id
}

export async function inbox(db: PoolClient, token: string | undefined, before?: string) {
  const user = await inboxUser(db, token)
  const { rows: [result] } = await db.query<{ unread_count: string; rows: CursorRow[] }>(`
    WITH visible AS (
      SELECT n.seq, n.kind, n.read_at, n.created_at, n.board_id,
        n.message_id, m.thread_id, m.author_id, t.object_id
      FROM discussion_notifications n
      JOIN discussion_messages m ON m.board_id = n.board_id AND m.id = n.message_id
      JOIN discussion_threads t ON t.board_id = m.board_id AND t.id = m.thread_id
      WHERE ${visibleNotification}
    )
    SELECT (SELECT count(*) FROM visible WHERE read_at IS NULL) AS unread_count,
      COALESCE((SELECT json_agg(to_jsonb(item) || jsonb_build_object('seq', item.seq::text) ORDER BY item.seq DESC) FROM (
        SELECT seq, kind, read_at, created_at, board_id, message_id, thread_id, author_id, object_id
        FROM visible WHERE ($2::bigint IS NULL OR seq < $2)
        ORDER BY visible.seq DESC LIMIT $3
      ) AS item), '[]') AS rows
  `, [user, before ?? null, pageSize + 1])
  const data = page(result.rows)
  return { notifications: data.items, next_before: data.next_before, unread_count: Number(result.unread_count) }
}

export async function markRead(db: PoolClient, token: string | undefined, boardId: string, messageId: string) {
  const user = await inboxUser(db, token)
  const updated = await db.query(`
    UPDATE discussion_notifications n SET read_at = COALESCE(n.read_at, clock_timestamp())
    WHERE ${visibleNotification} AND n.board_id = $2 AND n.message_id = $3
  `, [user, boardId, messageId])
  if (!updated.rowCount) throw new CanvasError(404)
  return user
}

export async function withDiscussionBoard<T>(db: Pool, boardId: string, token: string | undefined, write: boolean,
  work: (client: PoolClient, actor: { userId: string; role: BoardRole }) => Promise<T>) {
  return transaction(db, async client => {
    const actor = await lockBoardAccess(client, boardId, token, write ? 'writeDiscussion' : 'read')
    return work(client, actor)
  })
}
