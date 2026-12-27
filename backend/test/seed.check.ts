import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { sessionCookie } from '../src/auth/sessions.ts'
import { migrate, openDatabase } from '../src/db.ts'
import { demoEmail, seedDemo } from '../src/demo-seed.ts'

const origin = 'https://mirro.test'
const password = 'demo-password-for-tests'

test('demo seed against PostgreSQL', async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  const app = createApp(db, origin)
  t.after(async () => {
    try { await app.close(); await db.end() } finally { await pg.stop() }
  })
  await migrate(db)
  await assert.rejects(seedDemo(db, 'short'))
  const first = await seedDemo(db, password)
  assert.equal(first.created, true)
  assert.deepEqual(first.boards.map(board => board.title), ['Sprint 42 retro', 'Checkout system design'])
  const again = await seedDemo(db, password)
  assert.equal(again.created, false)
  assert.deepEqual(new Set(again.boards.map(board => board.id)), new Set(first.boards.map(board => board.id)))

  async function login(role: Parameters<typeof demoEmail>[0]) {
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin },
      payload: { email: demoEmail(role), password } })
    assert.equal(response.statusCode, 200)
    return response.cookies.find(cookie => cookie.name === sessionCookie)!.value
  }
  const [retro, design] = first.boards
  for (const role of ['owner', 'editor', 'commenter', 'viewer'] as const) {
    const cookie = `${sessionCookie}=${await login(role)}`
    for (const board of first.boards) {
      const response = await app.inject({ method: 'GET', url: `/api/boards/${board.id}`, headers: { origin, cookie } })
      assert.equal(response.statusCode, 200)
      assert.equal(response.json().board.role, role)
    }
  }
  const owner = `${sessionCookie}=${await login('owner')}`
  const versions = await app.inject({ method: 'GET', url: `/api/boards/${design.id}/versions`, headers: { origin, cookie: owner } })
  assert.equal(versions.statusCode, 200)
  const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM board_updates WHERE board_id = ANY($1::uuid[])',
    [[retro.id, design.id]])
  assert.equal(Number(rows[0].n), 2, 'each board is seeded as one CRDT update')
})
