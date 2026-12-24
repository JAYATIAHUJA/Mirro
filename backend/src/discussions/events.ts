import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { sessionCookie, sessionUser } from '../auth/sessions.ts'
import { boardAccess } from '../boards/access.ts'

type Change = { boardId: string; userId?: string }

export function discussionEvents(app: FastifyInstance, db: Pool, origin: string) {
  const listeners = new Set<{ change: (event: Change) => void; close: () => void }>()
  app.addHook('preClose', async () => {
    for (const listener of listeners) listener.close()
  })
  app.get('/discussion-events', async (request, reply) => {
    if (request.headers.origin && request.headers.origin !== origin) return reply.code(403).send()
    const token = request.cookies[sessionCookie]
    const user = await sessionUser(db, token)
    if (!user) return reply.code(401).send()
    if (listeners.size >= 256) return reply.code(503).send()
    reply.hijack()
    const stream = reply.raw
    const pending = new Set<string>()
    let working = false
    function close() {
      listeners.delete(listener)
      clearInterval(timer)
      stream.end()
    }
    function send(frame: string) {
      if (!stream.destroyed && !stream.writableEnded && !stream.write(frame)) close()
    }
    async function flush() {
      if (working) return
      working = true
      try {
        while (pending.size && listeners.has(listener)) {
          const id = pending.values().next().value!
          pending.delete(id)
          if (!await sessionUser(db, token)) { close(); return }
          if (await boardAccess(db, user!.id, id)) send(`event: change\ndata: ${id}\n\n`)
        }
      } catch { close() } finally { working = false }
    }
    const listener = {
      close,
      change({ boardId, userId }: Change) {
        if (userId && userId !== user.id) return
        if (pending.size >= 64) { close(); return }
        pending.add(boardId)
        void flush()
      },
    }
    const timer = setInterval(() => {
      void sessionUser(db, token).then(active => {
        if (active) send(': heartbeat\n\n')
        else close()
      }).catch(close)
    }, 20_000)
    listeners.add(listener)
    stream.once('close', close)
    stream.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    })
    send('event: ready\ndata: {}\n\n')
  })
  return (boardId: string, userId?: string) => {
    for (const listener of listeners) listener.change({ boardId, userId })
  }
}
