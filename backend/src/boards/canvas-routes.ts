import { randomBytes, randomUUID } from 'node:crypto'
import { hash } from '@node-rs/argon2'
import websocket from '@fastify/websocket'
import { Hocuspocus, type WebSocketLike } from '@hocuspocus/server'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import * as Y from 'yjs'
import { applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { cookieOptions, sessionCookie, sessionDigest, sessionUser } from '../auth/sessions.ts'
import { allows, boardAccess } from './access.ts'
import { CanvasError, createApiObject, patchApiObject, projectApi } from './canvas-model.ts'
import { canvasRole, createCanvasStore } from './canvas-store.ts'
import { checkBrowserRequest } from '../auth/browser.ts'
import { clusterEdit } from '../ai/cluster-edit.ts'
import { BriefStale, generatedEdit } from '../ai/diagram-edit.ts'
import { listVersions, restoreVersion, saveVersion } from './versions.ts'
import { openRoomBus } from './room-bus.ts'

const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' }
const objectId = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,128}$' }
const boardParams = { type: 'object', required: ['board_id'], properties: { board_id: uuid } }
const itemParams = {
  type: 'object', required: ['board_id', 'id'], properties: { board_id: uuid, id: objectId },
}
const body = { type: 'object', maxProperties: 16 }
const limit = 256 * 1024
const closed = { code: 4403, reason: 'Board access denied' }
interface BoardParams { board_id: string }
interface SocketContext { boardId: string; token: string; label?: string }

function bearer(request: FastifyRequest) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization ?? '')?.[1]
  if (!token) throw new CanvasError(401)
  return token
}

export const canvasRoutes: FastifyPluginAsync<{ db: Pool; origin: string }> = async (app, { db, origin }) => {
  const sockets = new Map<string, Set<{ close(code: number, reason: string): void }>>()
  const store = createCanvasStore(db, id => {
    for (const socket of sockets.get(id) ?? []) socket.close(1011, 'Room requires recovery')
  })
  const revisions = new WeakMap<Y.Doc, bigint>()
  const refreshing = new Set<string>()
  let bus: Awaited<ReturnType<typeof openRoomBus>> | undefined
  const reportBus = () => app.log.warn('Realtime replica relay temporarily unavailable')
  const rooms = new Hocuspocus<SocketContext>({
    quiet: true,
    async onAuthenticate({ documentName, context, connectionConfig }) {
      if (documentName !== context.boardId || store.fenced(documentName)) throw closed
      const role = await canvasRole(db, documentName, context.token)
      if (!role) throw closed
      const user = await sessionUser(db, context.token)
      if (!user) throw closed
      context.label = user.email.split('@')[0].slice(0, 40) || 'Board member'
      connectionConfig.readOnly = !allows(role, 'editCanvas')
    },
    async onLoadDocument({ documentName, document }) {
      revisions.set(document, await store.load(documentName, document))
    },
    async beforeHandleMessage({ documentName, context, connection }) {
      const role = await canvasRole(db, documentName, context.token)
      if (!role || store.fenced(documentName)) throw closed
      connection.readOnly = !allows(role, 'editCanvas')
    },
    async beforeHandleAwareness({ context, document, connection, states, removedClients }) {
      if (!context?.label || !connection) { states.clear(); removedClients.clear(); return }
      const owned = document.getClients(connection)
      for (const id of removedClients) if (!owned.has(id)) removedClients.delete(id)
      let claimed = owned.size > 0
      for (const [id, state] of states) {
        if ((!owned.has(id) && (claimed || document.awareness.getStates().has(id))) || id === document.clientID) {
          states.delete(id)
          continue
        }
        claimed = true
        const cursor = state.cursor as { x?: unknown; y?: unknown } | undefined
        const valid = cursor && [cursor.x, cursor.y].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7)
        states.set(id, { label: context.label, cursor: valid ? { x: cursor.x, y: cursor.y } : null })
      }
    },
    async onAwarenessUpdate({ documentName, document, added, updated, removed, transactionOrigin }) {
      if ((transactionOrigin as { source?: string } | null)?.source === 'redis') return
      const ids = [...added, ...updated, ...removed]
      if (ids.length && bus) bus.send(documentName, encodeAwarenessUpdate(document.awareness, ids))
    },
    async beforeSync({ documentName, document, connection, context, type, payload }) {
      // Yjs sync step 2 and update messages can both carry offline writes.
      if (connection.readOnly || (type !== 1 && type !== 2)) return
      if (payload.byteLength > limit) throw { code: 1009, reason: 'Update too large' }
      try {
        await store.run(documentName, context.token, 'editCanvas', doc => {
          try { Y.applyUpdate(doc, payload) } catch { throw new CanvasError(400) }
        }, (bytes, staged, previous, next) => publish(documentName, document, bytes, staged, previous, next,
          { source: 'connection', connection }))
      } catch {
        throw { code: 1011, reason: 'Update not accepted' }
      }
    },
  })
  function publish(id: string, live: Y.Doc, bytes: Uint8Array, staged: Y.Doc, previous: bigint, next: bigint, origin: unknown) {
    const update = revisions.get(live) === previous ? bytes : Y.encodeStateAsUpdate(staged, Y.encodeStateVector(live))
    Y.applyUpdate(live, update, origin)
    revisions.set(live, next)
    bus?.send(id)
  }
  function reconcile(id: string) {
    if (!rooms.documents.has(id) || refreshing.has(id) || store.fenced(id)) return
    refreshing.add(id)
    void store.ordered(id, async () => {
      const doc = rooms.documents.get(id)
      if (doc) revisions.set(doc, await store.load(id, doc, revisions.get(doc)))
    }).catch(reportBus).finally(() => refreshing.delete(id))
  }
  const redisUrl = process.env.MIRRO_REDIS_URL
  let repair: ReturnType<typeof setInterval> | undefined
  if (redisUrl) {
    bus = await openRoomBus(redisUrl, ({ boardId, presence }) => {
      if (presence === undefined) reconcile(boardId)
      else {
        const doc = rooms.documents.get(boardId)
        try {
          if (doc) applyAwarenessUpdate(doc.awareness, Buffer.from(presence, 'base64'), { source: 'redis' })
        } catch { reportBus() }
      }
    }, reportBus)
    repair = setInterval(() => { for (const id of rooms.documents.keys()) reconcile(id) }, 2000)
    repair.unref()
  }
  await app.register(websocket, { options: { maxPayload: limit, perMessageDeflate: false } })
  app.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store') })
  app.addHook('onClose', async () => { clearInterval(repair); bus?.close(); await rooms.destroy(); store.destroy() })

  app.get<{ Params: BoardParams }>('/sync/:board_id', {
    websocket: true,
    schema: { params: boardParams },
    async preValidation(request, reply) {
      const token = request.cookies[sessionCookie]
      const id = request.params.board_id
      if (request.headers.origin !== origin || !token || store.fenced(id) || !await canvasRole(db, id, token)) {
        return reply.code(403).send({ error: 'Board access denied' })
      }
    },
  }, (socket, request) => {
    const id = request.params.board_id
    const token = request.cookies[sessionCookie]!
    const set = sockets.get(id) ?? new Set()
    sockets.set(id, set)
    set.add(socket)
    let pending = Promise.resolve()
    let queued = 0
    const transport: WebSocketLike = {
      get readyState() { return socket.readyState },
      close: (code, reason) => socket.close(code, reason),
      send(data) {
        if (socket.readyState !== socket.OPEN) return
        if (queued >= 64) { socket.close(1013, 'Slow connection'); return }
        queued++
        pending = pending.then(async () => {
          if (socket.readyState !== socket.OPEN) return
          if (store.fenced(id) || !await canvasRole(db, id, token)) {
            socket.close(4403, 'Board access denied')
          } else if (socket.readyState === socket.OPEN) {
            if (socket.bufferedAmount > limit * 4) socket.close(1013, 'Slow connection')
            else if (typeof data === 'string' || !(data instanceof Blob)) socket.send(data)
            else socket.close(1011, 'Unexpected frame')
          }
        }).catch(() => { socket.close(1011, 'Board access unavailable') }).finally(() => { queued-- })
      },
    }
    const headers = new Headers({ origin })
    const connection = rooms.handleConnection(transport, new Request(`${origin}/api/sync/${id}`, { headers }), { boardId: id, token })
    socket.on('message', (data, binary) => {
      if (!binary || !Buffer.isBuffer(data)) { socket.close(1003, 'Expected binary update'); return }
      connection.handleMessage(data)
    })
    socket.on('pong', () => { connection.touch() })
    socket.on('error', () => { socket.terminate() })
    socket.on('close', (code, reason) => {
      set.delete(socket)
      if (!set.size) sockets.delete(id)
      connection.handleClose({ code, reason: reason.toString() })
    })
  })

  async function mutate<T>(id: string, token: string | undefined,
    step: (doc: Y.Doc, client: PoolClient, actor: string) => T | Promise<T>, action: 'editCanvas' | 'manage' = 'editCanvas') {
    const user = await sessionUser(db, token)
    if (!user) throw new CanvasError(401)
    const role = (await boardAccess(db, user.id, id))?.role
    if (!role) throw new CanvasError(404)
    if (!allows(role, action)) throw new CanvasError(403)
    const live = await rooms.openDirectConnection(id)
    try {
      return await store.run(id, token, action, step,
        (bytes, staged, previous, next) => publish(id, live.document!, bytes, staged, previous, next, { source: 'local' }))
    } finally {
      await live.disconnect()
    }
  }

  app.get<{ Params: BoardParams }>('/boards/:board_id/objects', { schema: { params: boardParams } }, async request => ({
    objects: await store.run(request.params.board_id, bearer(request), 'read', projectApi),
  }))
  app.post<{ Params: BoardParams }>('/boards/:board_id/objects', {
    schema: { params: boardParams, body }, bodyLimit: 32 * 1024,
  }, async (request, reply) => {
    const id = randomUUID()
    await mutate(request.params.board_id, bearer(request), doc => createApiObject(doc, id, request.body))
    return reply.code(201).send({ id })
  })
  app.patch<{ Params: BoardParams & { id: string } }>('/boards/:board_id/objects/:id', {
    schema: { params: itemParams, body }, bodyLimit: 32 * 1024,
  }, async (request, reply) => {
    await mutate(request.params.board_id, bearer(request), doc => patchApiObject(doc, request.params.id, request.body))
    return reply.code(204).send()
  })

  app.get<{ Params: BoardParams }>('/boards/:board_id/versions', { schema: { params: boardParams } }, request => {
    const id = request.params.board_id
    return store.run(id, request.cookies[sessionCookie], 'read', (_doc, client) => listVersions(client, id))
  })
  app.post<{ Params: BoardParams; Body: { label: string } }>('/boards/:board_id/versions', {
    onRequest: checkBrowserRequest(origin),
    schema: { params: boardParams, body: { type: 'object', required: ['label'], additionalProperties: false,
      properties: { label: { type: 'string', minLength: 1, maxLength: 120 } } } },
  }, async (request, reply) => {
    const id = request.params.board_id, label = request.body.label.trim()
    if (!label) throw new CanvasError(400)
    const result = await store.run(id, request.cookies[sessionCookie], 'editCanvas',
      (doc, client, actor) => saveVersion(client, doc, id, actor, label, 'manual'))
    return reply.code(201).send(result)
  })
  app.post<{ Params: BoardParams & { versionId: string } }>('/boards/:board_id/versions/:versionId/restore', {
    onRequest: checkBrowserRequest(origin),
    schema: { params: { type: 'object', required: ['board_id', 'versionId'], properties: { board_id: uuid, versionId: uuid } } },
  }, request => {
    const { board_id, versionId } = request.params
    return mutate(board_id, request.cookies[sessionCookie],
      (doc, client, actor) => restoreVersion(client, doc, board_id, actor, versionId), 'manage')
  })

  for (const action of ['apply', 'undo'] as const) {
    app.post<{ Params: BoardParams & { jobId: string } }>(`/boards/:board_id/ai-jobs/:jobId/${action}`, {
      onRequest: checkBrowserRequest(origin),
      schema: { params: { type: 'object', required: ['board_id', 'jobId'], properties: { board_id: uuid, jobId: uuid } } },
    }, async request => {
      const { board_id, jobId } = request.params
      return mutate(board_id, request.cookies[sessionCookie],
        (doc, client, actor) => clusterEdit(client, doc, board_id, actor, jobId, action === 'undo'))
    })
  }

  for (const action of ['apply', 'undo', 'redo'] as const) for (const [resource, kind] of [
    ['ai-diagrams', 'diagram'], ['ai-briefs', 'summary'],
  ] as const) {
    app.post<{ Params: BoardParams & { jobId: string }; Body: { revision: number } }>(
      `/boards/:board_id/${resource}/:jobId/${action}`, {
        onRequest: checkBrowserRequest(origin),
        schema: { params: { type: 'object', required: ['board_id', 'jobId'], properties: { board_id: uuid, jobId: uuid } },
          body: { type: 'object', required: ['revision'], additionalProperties: false,
            properties: { revision: { type: 'integer', minimum: 0, maximum: 2147483646 } } } },
      }, async (request, reply) => {
        const { board_id, jobId } = request.params
        try {
          return await mutate(board_id, request.cookies[sessionCookie],
            (doc, client, actor) => generatedEdit(client, doc, board_id, actor, jobId, action, request.body.revision, kind))
        } catch (error) {
          if (error instanceof BriefStale) return reply.code(409).send({ code: 'stale_sources' })
          throw error
        }
      })
  }

  if (process.env.MIRRO_ENABLE_EVAL === '1') {
    const roles = ['owner', 'editor', 'commenter', 'viewer'] as const
    const passwordHash = await hash(randomBytes(32))
    app.post('/eval/browser-session', { onRequest: checkBrowserRequest(origin) }, async (request, reply) => {
      const token = bearer(request)
      const user = await sessionUser(db, token)
      if (!user || user.email !== `eval-${user.id}@example.invalid`) throw new CanvasError(401)
      return reply.setCookie(sessionCookie, token, { ...cookieOptions, maxAge: 3600 }).code(204).send()
    })
    app.post('/eval/session', async () => {
      const id = randomUUID()
      const workspace = randomUUID()
      const users = roles.map(role => ({ role, id: randomUUID(), token: randomBytes(32).toString('base64url') }))
      const client = await db.connect()
      try {
        await client.query('BEGIN')
        for (const user of users) {
          await client.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',
            [user.id, `eval-${user.id}@example.invalid`, passwordHash])
          await client.query(`
            INSERT INTO sessions(token_digest,user_id,expires_at)
            VALUES($1,$2,clock_timestamp() + INTERVAL '1 hour')
          `, [sessionDigest(user.token), user.id])
        }
        await client.query("INSERT INTO workspaces(id,owner_id,name) VALUES($1,$2,'Evaluation')", [workspace, users[0].id])
        await client.query("INSERT INTO boards(id,workspace_id,title) VALUES($1,$2,'Evaluation')", [id, workspace])
        for (const user of users) {
          await client.query('INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2)', [workspace, user.id])
          if (user.role !== 'owner') await client.query(`
            INSERT INTO board_grants(workspace_id,board_id,user_id,role) VALUES($1,$2,$3,$4)
          `, [workspace, id, user.id, user.role])
        }
        await client.query('COMMIT')
        client.release()
      } catch (error) {
        client.release(true)
        throw error
      }
      return { board_id: id, ...Object.fromEntries(users.map(user => [`${user.role}_token`, user.token])) }
    })
  }
}
