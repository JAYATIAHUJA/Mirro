import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'pg'
import { checkBrowserRequest } from '../auth/browser.ts'
import { sessionCookie, sessionUser } from '../auth/sessions.ts'
import { transaction } from '../discussions/store.ts'
import { grantRoles, type BoardRole, type GrantRole } from './access.ts'
import { CanvasError } from './canvas-model.ts'
import { lockBoardAccess } from './canvas-store.ts'

const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' }
const params = (...keys: string[]) => ({
  type: 'object', required: keys, properties: Object.fromEntries(keys.map(key => [key, uuid])),
})
const createSchema = {
  type: 'object', additionalProperties: false, required: ['kind', 'role'],
  properties: {
    kind: { enum: ['invitation', 'link'] },
    role: { enum: grantRoles },
    recipient_id: uuid,
    expires_in_hours: { type: 'integer', minimum: 1, maximum: 168 },
  },
}
const tokenSchema = {
  type: 'object', additionalProperties: false, required: ['token'],
  properties: { token: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' } },
}
type Share = {
  kind: 'invitation' | 'link'; role: GrantRole; recipient_id?: string; expires_in_hours?: number
}
type BoardParams = { boardId: string }
const digest = (token: string) => createHash('sha256').update(token).digest()

export const sharingRoutes: FastifyPluginAsync<{ db: Pool; origin: string }> = async (app, { db, origin }) => {
  app.addHook('onRequest', checkBrowserRequest(origin))

  app.get<{ Params: BoardParams }>('/boards/:boardId/shares', {
    schema: { params: params('boardId') },
  }, request => transaction(db, async client => {
    const { boardId } = request.params
    await lockBoardAccess(client, boardId, request.cookies[sessionCookie], 'manage')
    const { rows } = await client.query(`
      SELECT id, kind, role, recipient_id, created_at, expires_at, revoked_at, used_at
      FROM board_shares WHERE board_id = $1
      ORDER BY (revoked_at IS NULL AND used_at IS NULL AND expires_at > statement_timestamp()) DESC,
        created_at DESC, id LIMIT 100
    `, [boardId])
    return { shares: rows }
  }))

  app.post<{ Params: BoardParams; Body: Share }>('/boards/:boardId/shares', {
    schema: { params: params('boardId'), body: createSchema },
  }, async (request, reply) => {
    const { boardId } = request.params
    const { kind, role, recipient_id: recipient, expires_in_hours: hours = 24 } = request.body
    if ((kind === 'invitation') !== Boolean(recipient)) throw new CanvasError(400)
    const token = randomBytes(32).toString('base64url')
    const id = randomUUID()
    const share = await transaction(db, async client => {
      const { userId } = await lockBoardAccess(client, boardId, request.cookies[sessionCookie], 'manage')
      if (recipient) {
        if (recipient === userId) throw new CanvasError(400)
        const target = await client.query('SELECT id FROM users WHERE id = $1 FOR KEY SHARE', [recipient])
        if (!target.rowCount) throw new CanvasError(404)
      }
      // Keep all active, unused shares within the owner's bounded management list.
      const { rows: [active] } = await client.query<{ count: string }>(`
        SELECT count(*) FROM board_shares WHERE board_id = $1
          AND revoked_at IS NULL AND used_at IS NULL AND expires_at > clock_timestamp()
      `, [boardId])
      if (Number(active.count) >= 100) throw new CanvasError(409)
      const { rows: [created] } = await client.query(`
        INSERT INTO board_shares (id, board_id, kind, role, recipient_id, token_digest, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp() + $7 * INTERVAL '1 hour')
        RETURNING id, kind, role, recipient_id, created_at, expires_at, revoked_at, used_at
      `, [id, boardId, kind, role, recipient ?? null, digest(token), hours])
      return created
    })
    return reply.code(201).send({ share, url: `${origin}/shared#share=${token}` })
  })

  app.delete<{ Params: BoardParams & { shareId: string } }>('/boards/:boardId/shares/:shareId', {
    schema: { params: params('boardId', 'shareId') },
  }, async (request, reply) => {
    const { boardId, shareId } = request.params
    await transaction(db, async client => {
      await lockBoardAccess(client, boardId, request.cookies[sessionCookie], 'manage')
      const updated = await client.query(`
        UPDATE board_shares SET revoked_at = COALESCE(revoked_at, clock_timestamp())
        WHERE board_id = $1 AND id = $2
      `, [boardId, shareId])
      if (!updated.rowCount) throw new CanvasError(404)
    })
    return reply.code(204).send()
  })

  app.post<{ Body: { token: string } }>('/shares/redeem', {
    schema: { body: tokenSchema },
  }, request => transaction(db, async client => {
    const user = await sessionUser(client, request.cookies[sessionCookie], true)
    if (!user) throw new CanvasError(401)
    const key = digest(request.body.token)
    const { rows: [board] } = await client.query<{ id: string; workspace_id: string; owner_id: string }>(`
      SELECT b.id, b.workspace_id, w.owner_id FROM board_shares s
      JOIN boards b ON b.id = s.board_id JOIN workspaces w ON w.id = b.workspace_id
      WHERE s.token_digest = $1 FOR UPDATE OF b
    `, [key])
    if (!board) throw new CanvasError(404)
    const { rows: [share] } = await client.query<Share & { id: string }>(`
      SELECT id, kind, role, recipient_id FROM board_shares
      WHERE token_digest = $1 AND revoked_at IS NULL AND used_at IS NULL AND expires_at > clock_timestamp()
    `, [key])
    if (!share || (share.kind === 'invitation' && share.recipient_id !== user.id)) throw new CanvasError(404)
    let role: BoardRole = 'owner'
    if (board.owner_id !== user.id) {
      await client.query(`
        INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2)
        ON CONFLICT (workspace_id,user_id) DO UPDATE SET user_id = EXCLUDED.user_id
      `, [board.workspace_id, user.id])
      const result = await client.query<{ role: GrantRole }>(`
        INSERT INTO board_grants(workspace_id,board_id,user_id,role) VALUES($1,$2,$3,$4)
        ON CONFLICT (board_id,user_id) DO UPDATE SET role = board_grants.role RETURNING role
      `, [board.workspace_id, board.id, user.id, share.role])
      role = result.rows[0].role
    }
    if (share.kind === 'invitation') {
      await client.query('UPDATE board_shares SET used_at = clock_timestamp() WHERE id = $1', [share.id])
    }
    return { board_id: board.id, role }
  }))
}
