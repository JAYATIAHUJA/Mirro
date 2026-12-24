import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { migrate, openDatabase, requireSchema } from '../src/db.ts'
import { sessionCookie } from '../src/auth/sessions.ts'

const origin = 'https://mirro.test'
const password = 'synthetic test passphrase'
const email = 'ada@example.test'
const base = '/api/auth'

function post(app: FastifyInstance, path: string, payload?: object, cookie?: string, remoteAddress?: string) {
  return app.inject({
    method: 'POST', url: `${base}/${path}`, payload, remoteAddress,
    headers: { origin, ...(cookie ? { cookie } : {}) },
  })
}

function read(app: FastifyInstance, cookie?: string) {
  return app.inject({ url: `${base}/session`, headers: cookie ? { cookie } : {} })
}

function sessionHeader(value: string | string[] | number | undefined) {
  assert.equal(typeof value, 'string')
  const header = String(value)
  assert.match(header, /^__Host-mirro-session=[A-Za-z0-9_-]{43};/)
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=604800']) {
    assert.ok(header.split('; ').includes(attribute))
  }
  assert.doesNotMatch(header, /;\s*Domain=/i)
  return header.split(';')[0]
}

test('Fastify auth with a clean PostgreSQL cluster', async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  const apps: FastifyInstance[] = []
  function app() {
    const instance = createApp(db, origin)
    apps.push(instance)
    return instance
  }
  t.after(async () => {
    try {
      await Promise.all(apps.map(instance => instance.close()))
      await db.end()
    } finally { await pg.stop() }
  })
  await assert.rejects(requireSchema(db))
  await Promise.all([migrate(db), migrate(db)])
  await requireSchema(db)

  await t.test('registration rejects invalid input and concurrent duplicates; stores only an Argon2id hash', async () => {
    const server = app()
    assert.equal((await post(server, 'register', { email, password: 'short' })).statusCode, 400)
    assert.equal((await post(server, 'register', { email, password: 123456789012 })).statusCode, 400)
    assert.equal((await post(server, 'register', { email, password, role: 'owner' })).statusCode, 400)
    const [first, second] = await Promise.all([
      post(server, 'register', { email: '  Ada@Example.test  ', password }),
      post(server, 'register', { email, password }),
    ])
    assert.deepEqual([first.statusCode, second.statusCode].sort(), [201, 409])
    const created = first.statusCode === 201 ? first : second
    const { user } = created.json()
    assert.deepEqual(Object.keys(user).sort(), ['email', 'id'])
    assert.equal(user.email, email)
    assert.equal(created.headers['set-cookie'], undefined)
    assert.equal(created.headers['cache-control'], 'no-store')
    const { rows } = await db.query('SELECT id, password_hash FROM users WHERE email = $1', [email])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, user.id)
    assert.match(rows[0].password_hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
  })

  await t.test('denies missing/cross-origin mutations and invalid sessions', async () => {
    const server = app()
    for (const path of ['register', 'login', 'logout']) {
      for (const untrusted of [undefined, 'null', 'https://other.mirro.test']) {
        const result = await server.inject({
          method: 'POST', url: `${base}/${path}`, payload: { email, password },
          headers: untrusted === undefined ? {} : { origin: untrusted },
        })
        assert.equal(result.statusCode, 403)
        assert.equal(result.headers['set-cookie'], undefined)
      }
    }
    for (const token of [undefined, `${sessionCookie}=bad`, `${sessionCookie}=${'a'.repeat(43)}`]) {
      assert.equal((await read(server, token)).statusCode, 401)
    }
    const known = await post(server, 'login', { email, password: 'wrong password' })
    const unknown = await post(server, 'login', { email: 'unknown@example.test', password: 'wrong password' })
    assert.equal(known.statusCode, 401)
    assert.equal(unknown.statusCode, 401)
    assert.deepEqual(known.json(), unknown.json())
    assert.equal(known.headers['set-cookie'], undefined)
  })

  await t.test('issues a secure cookie over the HTTP listener, persists sessions, and rotates and revokes them', async () => {
    const first = app()
    const address = await first.listen({ port: 0, host: '127.0.0.1' })
    const response = await fetch(`${address}${base}/login`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const user = (await response.json()).user
    const initial = sessionHeader(response.headers.get('set-cookie') ?? undefined)
    const key = createHash('sha256').update(initial.slice(initial.indexOf('=') + 1)).digest()
    const { rows: [stored] } = await db.query('SELECT token_digest, user_id, expires_at FROM sessions')
    assert.deepEqual(stored.token_digest, key)
    assert.equal(stored.user_id, user.id)
    assert.ok(stored.expires_at.getTime() > Date.now())
    await first.close()
    const second = app()
    assert.deepEqual((await read(second, initial)).json(), { user })
    const denied = await second.inject({
      method: 'POST', url: `${base}/logout`, headers: { origin: 'https://other.mirro.test', cookie: initial },
    })
    assert.equal(denied.statusCode, 403)
    assert.equal((await read(second, initial)).statusCode, 200)

    await db.query('ALTER TABLE sessions ADD CONSTRAINT reject_session CHECK (false) NOT VALID')
    try {
      const failed = await post(second, 'login', { email, password }, initial)
      assert.equal(failed.statusCode, 500)
      assert.deepEqual(failed.json(), { error: 'Request failed' })
      assert.equal(failed.headers['set-cookie'], undefined)
      assert.equal((await read(second, initial)).statusCode, 200)
    } finally {
      await db.query('ALTER TABLE sessions DROP CONSTRAINT reject_session')
    }

    const rotated = await post(second, 'login', { email, password }, initial)
    assert.equal(rotated.statusCode, 200)
    const next = sessionHeader(rotated.headers['set-cookie'])
    assert.notEqual(initial, next)
    assert.equal((await read(second, initial)).statusCode, 401)
    assert.deepEqual((await read(second, next)).json(), { user })

    const logout = await post(second, 'logout', undefined, next)
    assert.equal(logout.statusCode, 204)
    assert.match(String(logout.headers['set-cookie']), /^__Host-mirro-session=;/)
    assert.match(String(logout.headers['set-cookie']), /Expires=Thu, 01 Jan 1970/)
    assert.equal((await read(second, next)).statusCode, 401)
    assert.equal((await post(second, 'logout', undefined, next)).statusCode, 204)
  })

  await t.test('checks server-side expiry and never treats bearer data as a browser session', async () => {
    const server = app()
    const result = await post(server, 'login', { email, password })
    assert.equal(result.statusCode, 200)
    const cookie = sessionHeader(result.headers['set-cookie'])
    const token = cookie.slice(cookie.indexOf('=') + 1)
    const bearer = await server.inject({ url: `${base}/session`, headers: { authorization: `Bearer ${token}` } })
    assert.equal(bearer.statusCode, 401)
    const key = createHash('sha256').update(token).digest()
    await db.query("UPDATE sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE token_digest = $1", [key])
    assert.equal((await read(server, cookie)).statusCode, 401)
  })

  await t.test('rate-limits credentials by client address, without trusting forwarded headers by default', async () => {
    const server = app()
    for (const [path, max] of [['login', 10], ['register', 5]] as const) {
      for (let index = 0; index <= max; index++) {
        const result = await server.inject({
          method: 'POST', url: `${base}/${path}`, remoteAddress: '192.0.2.1',
          payload: { email, password: 'bogus' },
          headers: { origin, 'x-forwarded-for': `198.51.100.${index + 1}` },
        })
        assert.equal(result.statusCode, index === max ? 429 : path === 'login' ? 401 : 400)
        if (index === max) assert.ok(Number(result.headers['retry-after']) > 0)
      }
    }
    assert.equal((await post(server, 'login', { email, password }, undefined, '192.0.2.2')).statusCode, 200)
  })
})
