import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'pg'
import { checkBrowserRequest } from '../auth/browser.ts'
import { sessionCookie } from '../auth/sessions.ts'
import { discussionEvents } from './events.ts'
import { inbox, markRead, postMessage, setResolved, threadDetail, threads, transaction, withDiscussionBoard, type MessageInput } from './store.ts'
import { lockBoardAccess } from '../boards/canvas-store.ts'
import { postCritique } from '../ai/critique.ts'

const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' }
const objectId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' }
const params = (...keys: string[]) => ({
  type: 'object', required: keys, properties: Object.fromEntries(keys.map(key => [key, uuid])),
})
const body = (properties: Record<string, object>, required: string[]) => ({
  type: 'object', additionalProperties: false, required, properties,
})
const message = {
  id: uuid,
  body: { type: 'string', minLength: 1, maxLength: 2000 },
  mention_ids: { type: 'array', maxItems: 20, items: uuid },
}
const querystring = {
  type: 'object', additionalProperties: false,
  properties: { before: { type: 'string', pattern: '^[1-9][0-9]{0,17}$' } },
}
type Board = { boardId: string }
type Thread = Board & { threadId: string }
type Before = { before?: string }
const boardParams = params('boardId')
const threadParams = params('boardId', 'threadId')

export const discussionRoutes: FastifyPluginAsync<{ db: Pool; origin: string }> = async (app, { db, origin }) => {
  app.addHook('onRequest', checkBrowserRequest(origin))
  const changed = discussionEvents(app, db, origin)

  app.post<{ Params: Board & { jobId: string } }>('/boards/:boardId/ai-critiques/:jobId/publish', {
    schema: { params: params('boardId', 'jobId') },
  }, async request => {
    const { boardId, jobId } = request.params
    const result = await transaction(db, async client => {
      const { userId } = await lockBoardAccess(client, boardId, request.cookies[sessionCookie], 'editCanvas')
      return postCritique(client, boardId, userId, jobId)
    })
    if (result.created && result.threads.length) changed(boardId)
    return { threads: result.threads }
  })

  app.get<{ Params: Board; Querystring: Before }>('/boards/:boardId/threads', {
    schema: { params: boardParams, querystring },
  }, request => {
    const { boardId } = request.params
    return withDiscussionBoard(db, boardId, request.cookies[sessionCookie], false,
      client => threads(client, boardId, request.query.before))
  })

  app.get<{ Params: Thread; Querystring: Before }>('/boards/:boardId/threads/:threadId', {
    schema: { params: threadParams, querystring },
  }, request => {
    const { boardId, threadId } = request.params
    return withDiscussionBoard(db, boardId, request.cookies[sessionCookie], false,
      client => threadDetail(client, boardId, threadId, request.query.before))
  })

  app.post<{ Params: Board; Body: MessageInput & { object_id: string } }>('/boards/:boardId/threads', {
    schema: { params: boardParams, body: body({ ...message, object_id: objectId }, ['id', 'object_id', 'body']) },
    bodyLimit: 16 * 1024,
  }, async (request, reply) => {
    const { boardId } = request.params
    const input = request.body
    const created = await withDiscussionBoard(db, boardId, request.cookies[sessionCookie], true,
      (client, { userId }) => postMessage(client, boardId, userId, input, { objectId: input.object_id }))
    if (created) changed(boardId)
    return reply.code(created ? 201 : 200).send({ id: input.id })
  })

  app.post<{ Params: Thread; Body: MessageInput }>('/boards/:boardId/threads/:threadId/replies', {
    schema: { params: threadParams, body: body(message, ['id', 'body']) },
    bodyLimit: 16 * 1024,
  }, async (request, reply) => {
    const { boardId, threadId } = request.params
    const input = request.body
    const created = await withDiscussionBoard(db, boardId, request.cookies[sessionCookie], true,
      (client, { userId }) => postMessage(client, boardId, userId, input, { threadId }))
    if (created) changed(boardId)
    return reply.code(created ? 201 : 200).send({ id: input.id })
  })

  app.patch<{ Params: Thread; Body: { resolved: boolean } }>('/boards/:boardId/threads/:threadId', {
    schema: { params: threadParams, body: body({ resolved: { type: 'boolean' } }, ['resolved']) },
  }, async (request, reply) => {
    const { boardId, threadId } = request.params
    await withDiscussionBoard(db, boardId, request.cookies[sessionCookie], true, (client, { userId, role }) =>
      setResolved(client, boardId, threadId, userId, role, request.body.resolved))
    changed(boardId)
    return reply.code(204).send()
  })

  app.get<{ Querystring: Before }>('/notifications', { schema: { querystring } }, request =>
    transaction(db, client => inbox(client, request.cookies[sessionCookie], request.query.before)))

  app.put<{ Params: Board & { messageId: string } }>('/notifications/:boardId/:messageId/read', {
    schema: { params: params('boardId', 'messageId') },
  }, async (request, reply) => {
    const { boardId, messageId } = request.params
    const userId = await transaction(db, client => markRead(client, request.cookies[sessionCookie], boardId, messageId))
    changed(boardId, userId)
    return reply.code(204).send()
  })
}
