import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { sessionCookie, sessionUser } from '../src/auth/sessions.ts'
import { migrate, openDatabase } from '../src/db.ts'

const origin = 'https://mirro.test'
type Fixture = { board_id: string; owner_token: string; editor_token: string; viewer_token: string }
type Share = { share: { id: string }; url: string }

test('board sharing against PostgreSQL', async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  process.env.NODE_ENV = 'test'
  process.env.MIRRO_ENABLE_EVAL = '1'
  let app = createApp(db, origin)
  t.after(async () => {
    try { await app.close(); await db.end() } finally { await pg.stop() }
  })
  await migrate(db)
  function send(method: 'GET' | 'POST' | 'DELETE', path: string, user?: string, payload?: object, site = origin) {
    return app.inject({ method, url: `/api${path}`, payload,
      headers: { origin: site, ...(user ? { cookie: `${sessionCookie}=${user}` } : {}) } })
  }
  const fixture = async () => (await send('POST', '/eval/session')).json<Fixture>()
  const board = await fixture()
  const outsider = await fixture()
  const boardPath = `/boards/${board.board_id}`
  const path = `${boardPath}/shares`
  const target = (await sessionUser(db, outsider.owner_token))!.id
  const tokenOf = (item: Share) => new URLSearchParams(new URL(item.url).hash.slice(1)).get('share')!
  const redeem = (item: Share, user?: string, site = origin) => send('POST', '/shares/redeem', user, { token: tokenOf(item) }, site)
  const create = async (payload: object) => {
    const result = await send('POST', path, board.owner_token, payload)
    assert.equal(result.statusCode, 201)
    assert.equal(result.headers['cache-control'], 'no-store')
    return result.json<Share>()
  }

  await t.test('only the owner can create or list valid shares, and tokens are only issued once', async () => {
    assert.equal((await send('GET', path)).statusCode, 401)
    assert.equal((await send('GET', path, board.editor_token)).statusCode, 403)
    assert.equal((await send('GET', path, outsider.owner_token)).statusCode, 404)
    const payload = { kind: 'link', role: 'viewer' }
    assert.equal((await send('POST', path, board.viewer_token, payload)).statusCode, 403)
    assert.equal((await send('POST', path, board.owner_token, { ...payload, role: 'owner' })).statusCode, 400)
    assert.equal((await send('POST', path, board.owner_token, { ...payload, expires_in_hours: 169 })).statusCode, 400)
    assert.equal((await send('POST', path, board.owner_token, { ...payload, recipient_id: target })).statusCode, 400)
    assert.equal((await send('POST', path, board.owner_token, { kind: 'invitation', role: 'viewer', recipient_id: randomUUID() })).statusCode, 404)
    const item = await create(payload)
    const url = new URL(item.url)
    assert.equal(url.origin, origin)
    assert.equal(url.pathname, '/shared')
    assert.equal(url.search, '')
    const token = tokenOf(item)
    assert.match(token, /^[A-Za-z0-9_-]{43}$/)
    const list = await send('GET', path, board.owner_token)
    assert.equal(list.statusCode, 200)
    assert.equal(list.body.includes(token), false)
    assert.equal(list.body.includes('token_digest'), false)
    const { rows } = await db.query('SELECT token_digest FROM board_shares WHERE id = $1', [item.share.id])
    assert.deepEqual(rows[0].token_digest, createHash('sha256').update(token).digest())
  })

  await t.test('an invitation is account-bound, survives restart, and has one concurrent redemption winner', async () => {
    const invitation = await create({ kind: 'invitation', role: 'commenter', recipient_id: target })
    assert.equal((await redeem(invitation)).statusCode, 401)
    assert.equal((await redeem(invitation, outsider.viewer_token)).statusCode, 404)
    assert.equal((await redeem(invitation, outsider.owner_token, 'https://other.test')).statusCode, 403)
    await app.close()
    app = createApp(db, origin)
    const both = await Promise.all([redeem(invitation, outsider.owner_token), redeem(invitation, outsider.owner_token)])
    assert.deepEqual(both.map(result => result.statusCode).sort(), [200, 404])
    assert.deepEqual(both.find(result => result.statusCode === 200)!.json(), { board_id: board.board_id, role: 'commenter' })
    const allowed = await send('GET', boardPath, outsider.owner_token)
    assert.equal(allowed.statusCode, 200)
    assert.equal(allowed.json().board.role, 'commenter')
    assert.equal((await send('GET', path, outsider.owner_token)).statusCode, 403)
  })

  await t.test('links are reusable until revoked and do not replace an existing role', async () => {
    const shared = await create({ kind: 'link', role: 'editor' })
    assert.equal((await redeem(shared, outsider.owner_token)).json().role, 'commenter')
    assert.equal((await redeem(shared, board.viewer_token)).json().role, 'viewer')
    assert.equal((await redeem(shared, outsider.editor_token)).json().role, 'editor')
    assert.equal((await redeem(shared, outsider.viewer_token)).json().role, 'editor')
    assert.equal((await send('DELETE', `${path}/${shared.share.id}`, outsider.owner_token)).statusCode, 403)
    assert.equal((await send('DELETE', `${path}/${shared.share.id}`, board.owner_token)).statusCode, 204)
    assert.equal((await send('DELETE', `${path}/${shared.share.id}`, board.owner_token)).statusCode, 204)
    assert.equal((await redeem(shared, outsider.owner_token)).statusCode, 404)
    assert.equal((await send('GET', boardPath, outsider.editor_token)).statusCode, 200)
  })

  await t.test('expiry and a failed grant leave no accidental access or consumed invitation', async () => {
    const other = await fixture()
    const id = (await sessionUser(db, other.owner_token))!.id
    const expired = await create({ kind: 'link', role: 'viewer' })
    await db.query(`
      UPDATE board_shares SET created_at = clock_timestamp() - INTERVAL '2 hour',
        expires_at = clock_timestamp() - INTERVAL '1 hour' WHERE id = $1
    `, [expired.share.id])
    assert.equal((await redeem(expired, other.owner_token)).statusCode, 404)
    const invitation = await create({ kind: 'invitation', role: 'viewer', recipient_id: id })
    await db.query('ALTER TABLE board_grants ADD CONSTRAINT fail_sharing CHECK (false) NOT VALID')
    try {
      assert.equal((await redeem(invitation, other.owner_token)).statusCode, 500)
      assert.equal((await send('GET', boardPath, other.owner_token)).statusCode, 404)
      const { rows } = await db.query('SELECT used_at FROM board_shares WHERE id = $1', [invitation.share.id])
      assert.equal(rows[0].used_at, null)
    } finally { await db.query('ALTER TABLE board_grants DROP CONSTRAINT fail_sharing') }
    assert.equal((await redeem(invitation, other.owner_token)).json().role, 'viewer')
  })
})
