import { randomBytes, randomUUID } from 'node:crypto'
import rateLimit from '@fastify/rate-limit'
import { Algorithm, hash, verify } from '@node-rs/argon2'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { cookieOptions, issueSession, revokeSession, sessionCookie, sessionLifetime, sessionUser, type User } from './sessions.ts'

const passwordOptions = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
}
const maxActivePasswordChecks = 4
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/

interface Credentials { email: string; password: string }
type CredentialRequest = FastifyRequest<{ Body: Credentials }>

function credentialsSchema(minLength: number) {
  return {
    body: {
      type: 'object', required: ['email', 'password'], additionalProperties: false,
      properties: {
        email: { type: 'string', minLength: 3, maxLength: 254 },
        password: { type: 'string', minLength, maxLength: 128 },
      },
    },
  } as const
}

export const authRoutes: FastifyPluginAsync<{ db: Pool; origin: string }> = async (app, { db, origin }) => {
  await app.register(rateLimit, { global: false })
  const missingUser = await hash(randomBytes(32), passwordOptions)
  let activeChecks = 0

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (request.method === 'POST' && request.headers.origin !== origin) {
      return reply.code(403).send({ error: 'Untrusted origin' })
    }
  })

  function withPasswordSlot(work: (request: CredentialRequest, reply: FastifyReply) => Promise<unknown>) {
    return async (request: CredentialRequest, reply: FastifyReply) => {
      if (activeChecks >= maxActivePasswordChecks) {
        return reply.header('Retry-After', '1').code(429).send({ error: 'Try again shortly' })
      }
      activeChecks++
      try {
        return await work(request, reply)
      } finally {
        activeChecks--
      }
    }
  }

  function normalizeEmail(submitted: string) {
    const email = submitted.trim().toLowerCase()
    return emailPattern.test(email) ? email : null
  }

  app.post<{ Body: Credentials }>('/register', {
    schema: credentialsSchema(12), config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, withPasswordSlot(async (request, reply) => {
    const { email: submitted, password } = request.body
    const email = normalizeEmail(submitted)
    if (!email) return reply.code(400).send({ error: 'Invalid email format' })
    const { rows: [user] } = await db.query<User>(`
      INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)
      ON CONFLICT (email) DO NOTHING RETURNING id, email
    `, [randomUUID(), email, await hash(password, passwordOptions)])
    if (!user) return reply.code(409).send({ error: 'Account could not be registered' })
    return reply.code(201).send({ user })
  }))

  app.post<{ Body: Credentials }>('/login', {
    schema: credentialsSchema(1), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, withPasswordSlot(async (request, reply) => {
    const { email: submitted, password } = request.body
    const email = normalizeEmail(submitted)
    const { rows: [account] } = await db.query<User & { password_hash: string }>(
      'SELECT id, email, password_hash FROM users WHERE email = $1', [email],
    )
    const valid = await verify(account?.password_hash ?? missingUser, password)
    if (!account || !valid) return reply.code(401).send({ error: 'Invalid email or password' })
    const user = { id: account.id, email: account.email }
    const token = await issueSession(db, user.id, request.cookies[sessionCookie])
    return reply.setCookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionLifetime }).send({ user })
  }))

  app.post('/logout', async (request, reply) => {
    await revokeSession(db, request.cookies[sessionCookie])
    return reply.clearCookie(sessionCookie, cookieOptions).code(204).send()
  })

  app.get('/session', async (request, reply) => {
    const user = await sessionUser(db, request.cookies[sessionCookie])
    if (!user) return reply.code(401).send({ error: 'Authentication required' })
    return reply.send({ user })
  })
}
