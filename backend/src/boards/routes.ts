import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import type { Pool } from 'pg'
import { browserUser, checkBrowserRequest } from '../auth/browser.ts'
import { allows, boardAccess, boardAccessSelect, grantRoles, type BoardAccess, type BoardAction, type GrantRole } from './access.ts'

const uuid = { type: 'string', pattern: '^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' } as const
const params = (...keys: string[]) => ({
  type: 'object', required: keys, properties: Object.fromEntries(keys.map(key => [key, uuid])),
})
const body = (key: string, value: object) => ({
  type: 'object', required: [key], additionalProperties: false, properties: { [key]: value },
})
const label = { type: 'string', minLength: 1, maxLength: 120, pattern: '\\S' } as const
const workspaceSchema = { params: params('workspaceId') }
const boardSchema = { params: params('boardId') }
const workspaceMemberSchema = { params: params('workspaceId', 'userId') }
const grantSchema = { params: params('boardId', 'userId') }
const missing = (reply: FastifyReply) => reply.code(404).send({ error: 'Not found' })
const forbidden = (reply: FastifyReply) => reply.code(403).send({ error: 'Permission denied' })

interface Workspace { id: string; name: string; role: 'owner' | 'member' }
const workspaceSelect = `
  SELECT w.id, w.name, CASE WHEN w.owner_id = $1 THEN 'owner' ELSE 'member' END AS role
  FROM workspaces w
  JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $1
`

declare module 'fastify' {
  interface FastifyRequest { mirroUserId: string }
}

export const boardRoutes: FastifyPluginAsync<{ db: Pool; origin: string }> = async (app, { db, origin }) => {
  app.decorateRequest('mirroUserId', '')
  app.addHook('onRequest', checkBrowserRequest(origin))
  app.addHook('onRequest', async (request, reply) => {
    const user = await browserUser(db, request)
    if (!user) return reply.code(401).send({ error: 'Authentication required' })
    request.mirroUserId = user.id
  })

  async function workspaceFor(reply: FastifyReply, userId: string, id: string, ownerOnly = false) {
    const { rows: [workspace] } = await db.query<Workspace>(`${workspaceSelect} WHERE w.id = $2`, [userId, id])
    if (!workspace) missing(reply)
    else if (ownerOnly && workspace.role !== 'owner') forbidden(reply)
    else return workspace
  }

  async function boardFor(reply: FastifyReply, userId: string, id: string, action: BoardAction = 'read') {
    const board = await boardAccess(db, userId, id)
    if (!board) missing(reply)
    else if (!allows(board.role, action)) forbidden(reply)
    else return board
  }

  app.get('/workspaces', async request => {
    const { rows } = await db.query<Workspace>(`${workspaceSelect} ORDER BY w.name, w.id`, [request.mirroUserId])
    return { workspaces: rows }
  })

  app.post<{ Body: { name: string } }>('/workspaces', { schema: { body: body('name', label) } }, async (request, reply) => {
    const id = randomUUID()
    const name = request.body.name.trim()
    await db.query(`
      WITH created AS (INSERT INTO workspaces (id, owner_id, name) VALUES ($1, $2, $3) RETURNING id, owner_id)
      INSERT INTO workspace_members (workspace_id, user_id) SELECT id, owner_id FROM created
    `, [id, request.mirroUserId, name])
    return reply.code(201).send({ workspace: { id, name, role: 'owner' } })
  })

  app.get<{ Params: { workspaceId: string } }>('/workspaces/:workspaceId/members', { schema: workspaceSchema }, async (request, reply) => {
    const workspace = await workspaceFor(reply, request.mirroUserId, request.params.workspaceId, true)
    if (!workspace) return
    const { rows } = await db.query(`
      SELECT m.user_id AS id, split_part(u.email, '@', 1) AS label
      FROM workspace_members m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = $1 ORDER BY label, id
    `, [workspace.id])
    return { members: rows }
  })

  app.put<{ Params: { workspaceId: string; userId: string } }>('/workspaces/:workspaceId/members/:userId', { schema: workspaceMemberSchema }, async (request, reply) => {
    const workspace = await workspaceFor(reply, request.mirroUserId, request.params.workspaceId, true)
    if (!workspace) return
    const result = await db.query(`
      INSERT INTO workspace_members (workspace_id, user_id)
      SELECT $1, id FROM users WHERE id = $2
      ON CONFLICT (workspace_id, user_id) DO UPDATE SET user_id = EXCLUDED.user_id
    `, [workspace.id, request.params.userId])
    return result.rowCount ? reply.code(204).send() : missing(reply)
  })

  app.delete<{ Params: { workspaceId: string; userId: string } }>('/workspaces/:workspaceId/members/:userId', { schema: workspaceMemberSchema }, async (request, reply) => {
    const workspace = await workspaceFor(reply, request.mirroUserId, request.params.workspaceId, true)
    if (!workspace) return
    if (request.params.userId.toLowerCase() === request.mirroUserId) return forbidden(reply)
    await db.query('DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspace.id, request.params.userId])
    return reply.code(204).send()
  })

  app.get<{ Params: { workspaceId: string } }>('/workspaces/:workspaceId/boards', { schema: workspaceSchema }, async (request, reply) => {
    const workspace = await workspaceFor(reply, request.mirroUserId, request.params.workspaceId)
    if (!workspace) return
    const { rows } = await db.query<BoardAccess>(`${boardAccessSelect} AND b.workspace_id = $2 ORDER BY b.title, b.id`, [request.mirroUserId, workspace.id])
    return { boards: rows }
  })

  app.post<{ Params: { workspaceId: string }; Body: { title: string } }>('/workspaces/:workspaceId/boards', {
    schema: { ...workspaceSchema, body: body('title', label) },
  }, async (request, reply) => {
    const workspace = await workspaceFor(reply, request.mirroUserId, request.params.workspaceId, true)
    if (!workspace) return
    const { rows: [board] } = await db.query<BoardAccess>(`
      INSERT INTO boards (id, workspace_id, title) VALUES ($1, $2, $3)
      RETURNING id, workspace_id, title, 'owner' AS role
    `, [randomUUID(), workspace.id, request.body.title.trim()])
    return reply.code(201).send({ board })
  })

  app.get<{ Params: { boardId: string } }>('/boards/:boardId', { schema: boardSchema }, async (request, reply) => {
    const board = await boardFor(reply, request.mirroUserId, request.params.boardId)
    if (board) return { board }
  })

  app.patch<{ Params: { boardId: string }; Body: { title: string } }>('/boards/:boardId', {
    schema: { ...boardSchema, body: body('title', label) },
  }, async (request, reply) => {
    const access = await boardFor(reply, request.mirroUserId, request.params.boardId, 'manage')
    if (!access) return
    const { rows: [board] } = await db.query<BoardAccess>(`
      UPDATE boards SET title = $2 WHERE id = $1 RETURNING id, workspace_id, title, 'owner' AS role
    `, [access.id, request.body.title.trim()])
    return board ? { board } : missing(reply)
  })

  app.delete<{ Params: { boardId: string } }>('/boards/:boardId', { schema: boardSchema }, async (request, reply) => {
    const board = await boardFor(reply, request.mirroUserId, request.params.boardId, 'manage')
    if (!board) return
    await db.query('DELETE FROM boards WHERE id = $1', [board.id])
    return reply.code(204).send()
  })

  app.get<{ Params: { boardId: string } }>('/boards/:boardId/members', { schema: boardSchema }, async (request, reply) => {
    const board = await boardFor(reply, request.mirroUserId, request.params.boardId, 'writeDiscussion')
    if (!board) return
    // Check the caller and fetch members in one statement so a concurrent revocation cannot disclose the roster.
    const { rows } = await db.query(`
      WITH visible AS (${boardAccessSelect} AND b.id = $2 AND (w.owner_id = $1 OR g.role IN ('editor', 'commenter'))),
      members AS (
        SELECT w.owner_id AS id, 'owner' AS role FROM visible v JOIN workspaces w ON w.id = v.workspace_id
        UNION ALL
        SELECT g.user_id AS id, g.role FROM board_grants g JOIN visible v ON v.id = g.board_id
      )
      SELECT m.id, split_part(u.email, '@', 1) AS label, m.role
      FROM members m JOIN users u ON u.id = m.id ORDER BY label, id
    `, [request.mirroUserId, board.id])
    return rows.length ? { members: rows } : missing(reply)
  })

  app.put<{ Params: { boardId: string; userId: string }; Body: { role: GrantRole } }>('/boards/:boardId/grants/:userId', {
    schema: { ...grantSchema, body: body('role', { type: 'string', enum: grantRoles }) },
  }, async (request, reply) => {
    const board = await boardFor(reply, request.mirroUserId, request.params.boardId, 'manage')
    if (!board) return
    if (request.params.userId.toLowerCase() === request.mirroUserId) return forbidden(reply)
    const result = await db.query(`
      INSERT INTO board_grants (board_id, workspace_id, user_id, role)
      SELECT b.id, b.workspace_id, m.user_id, $3
      FROM boards b JOIN workspace_members m ON m.workspace_id = b.workspace_id
      WHERE b.id = $1 AND m.user_id = $2
      FOR KEY SHARE OF b, m
      ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role
    `, [board.id, request.params.userId, request.body.role])
    return result.rowCount ? reply.code(204).send() : missing(reply)
  })

  app.delete<{ Params: { boardId: string; userId: string } }>('/boards/:boardId/grants/:userId', { schema: grantSchema }, async (request, reply) => {
    const board = await boardFor(reply, request.mirroUserId, request.params.boardId, 'manage')
    if (!board) return
    if (request.params.userId.toLowerCase() === request.mirroUserId) return forbidden(reply)
    await db.query('DELETE FROM board_grants WHERE board_id = $1 AND user_id = $2', [board.id, request.params.userId])
    return reply.code(204).send()
  })
}
