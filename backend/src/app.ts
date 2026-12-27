import cookie from '@fastify/cookie'
import Fastify, { LogController, type FastifyServerOptions } from 'fastify'
import type { Pool } from 'pg'
import { authRoutes } from './auth/routes.ts'
import { boardRoutes } from './boards/routes.ts'
import { canvasRoutes } from './boards/canvas-routes.ts'
import { discussionRoutes } from './discussions/routes.ts'
import { sharingRoutes } from './boards/sharing.ts'
import { aiRoutes } from './ai/routes.ts'
import { voiceRoutes } from './ai/voice.ts'

export function createApp(db: Pool, origin: string, options: Pick<FastifyServerOptions, 'logger' | 'trustProxy'> = {}, aiEnabled: boolean | 'rules' = false) {
  const app = Fastify({
    ...options,
    bodyLimit: 4096,
    logController: new LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })
  app.setErrorHandler((error, request, reply) => {
    const code = error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : undefined
    const status = typeof code === 'number' && code >= 400 && code < 600 ? code : 500
    if (status >= 500) request.log.error({ route: request.routeOptions.url }, 'Request failed')
    const message = status === 429 ? 'Too many attempts'
      : status >= 500 ? 'Request failed' : 'Invalid request'
    return reply.code(status).send({ error: message })
  })
  app.register(cookie)
  app.get('/api/health', async (_request, reply) => {
    await db.query('SELECT 1')
    return reply.header('cache-control', 'no-store').send({ ok: true })
  })
  app.register(authRoutes, { prefix: '/api/auth', db, origin })
  app.register(boardRoutes, { prefix: '/api', db, origin })
  app.register(canvasRoutes, { prefix: '/api', db, origin })
  app.register(discussionRoutes, { prefix: '/api', db, origin })
  app.register(sharingRoutes, { prefix: '/api', db, origin })
  app.register(aiRoutes, { prefix: '/api', db, origin, enabled: aiEnabled })
  app.register(voiceRoutes, { prefix: '/api', db, origin })
  return app
}
