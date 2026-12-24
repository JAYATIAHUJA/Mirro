import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { sessionCookie, sessionUser } from './sessions.ts'

export function checkBrowserRequest(origin: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.origin !== origin) {
      return reply.code(403).send({ error: 'Untrusted origin' })
    }
  }
}

export function browserUser(db: Pool, request: FastifyRequest) {
  return sessionUser(db, request.cookies[sessionCookie])
}
