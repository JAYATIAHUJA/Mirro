import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'pg'
import { browserUser, checkBrowserRequest } from '../auth/browser.ts'
import { sessionCookie } from '../auth/sessions.ts'
import { allows, boardAccess } from '../boards/access.ts'
import { CanvasError } from '../boards/canvas-model.ts'
import { lockBoardAccess } from '../boards/canvas-store.ts'
import { transaction } from '../discussions/store.ts'
import { extractContext, maxSelection, objectId } from './contracts.ts'

const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' }
const params = { type: 'object', required: ['boardId'], properties: { boardId: uuid } }
const columns = 'id, status, attempt, selected_ids, created_at, result, error_code'
const route = '/boards/:boardId/ai-jobs'
type Params = { boardId: string }
type Request = { request_id: string; selected_ids: string[] }

export const aiRoutes: FastifyPluginAsync<{ db: Pool; origin: string; enabled: boolean }> = async (app, { db, origin, enabled }) => {
  app.addHook('onRequest', checkBrowserRequest(origin))

  app.get<{ Params: Params }>(route, { schema: { params } }, async request => {
    const user = await browserUser(db, request)
    if (!user) throw new CanvasError(401)
    const access = await boardAccess(db, user.id, request.params.boardId)
    if (!access) throw new CanvasError(404)
    if (!allows(access.role, 'editCanvas')) throw new CanvasError(403)
    const { rows } = await db.query(`
      SELECT ${columns} FROM ai_jobs WHERE board_id = $1 AND requester_id = $2
      ORDER BY created_at DESC, id DESC LIMIT 10
    `, [access.id, user.id])
    return { enabled, jobs: rows }
  })

  app.post<{ Params: Params; Body: Request }>(route, {
    schema: { params, body: {
      type: 'object', additionalProperties: false, required: ['request_id', 'selected_ids'],
      properties: { request_id: uuid, selected_ids: { type: 'array', uniqueItems: true, maxItems: maxSelection, items: objectId } },
    } },
  }, async (request, reply) => {
    const { boardId } = request.params
    const ids = [...request.body.selected_ids].sort()
    const outcome = await transaction(db, async client => {
      const { userId } = await lockBoardAccess(client, boardId, request.cookies[sessionCookie], 'editCanvas')
      if (!enabled) return { status: 503, error: 'ai_disabled' }
      await client.query('SELECT pg_advisory_xact_lock(4006, hashtext($1))', [userId])
      const { rows: [previous] } = await client.query(`
        SELECT board_id, ${columns} FROM ai_jobs WHERE requester_id = $1 AND request_key = $2
      `, [userId, request.body.request_id])
      if (previous) {
        const { board_id, ...job } = previous
        return board_id === boardId && JSON.stringify(job.selected_ids) === JSON.stringify(ids)
          ? { status: 202, job } : { status: 409, error: 'request_changed' }
      }
      const { rows: [limits] } = await client.query(`
        SELECT count(*) FILTER (WHERE created_at > clock_timestamp() - INTERVAL '1 hour') AS recent,
          bool_or(status IN ('queued','running')) AS active
        FROM ai_jobs WHERE requester_id = $1 AND
          (created_at > clock_timestamp() - INTERVAL '1 hour' OR status IN ('queued','running'))
      `, [userId])
      if (limits.active) return { status: 409, error: 'job_active' }
      if (Number(limits.recent) >= 12) return { status: 429, error: 'job_limit' }
      const context = await extractContext(client, boardId, ids)
      if (!context) return { status: 409, error: 'selection_changed' }
      if (!context.objects.length) return { status: 422, error: 'empty_context' }
      const { rows: [job] } = await client.query(`
        INSERT INTO ai_jobs(id, board_id, requester_id, request_key, selected_ids, context)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING ${columns}
      `, [randomUUID(), boardId, userId, request.body.request_id, ids, context])
      return { status: 202, job }
    })
    return reply.code(outcome.status).send(outcome.job ? { job: outcome.job } : { code: outcome.error })
  })
}
