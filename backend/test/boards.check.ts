import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { allows, boardAccess, type BoardAction, type BoardRole } from '../src/boards/access.ts'
import { migrate, openDatabase, requireSchema } from '../src/db.ts'

const origin = 'https://mirro.test'
const password = 'synthetic test passphrase'
const workspacePath = '/api/workspaces'

test('workspace and board authorization with PostgreSQL', async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  const app = createApp(db, origin)
  t.after(async () => {
    try {
      await app.close()
      await db.end()
    } finally { await pg.stop() }
  })
  await db.query(await readFile(new URL('../migrations/001_auth.sql', import.meta.url), 'utf8'))
  await db.query("CREATE TABLE mirro_migrations (id text PRIMARY KEY); INSERT INTO mirro_migrations VALUES ('001_auth')")

  function send(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, cookie?: string, payload?: object) {
    return app.inject({ method, url: path, payload, headers: { origin, ...(cookie ? { cookie } : {}) } })
  }
  async function account(label: string) {
    const credentials = { email: `${label}@example.test`, password }
    const registered = await send('POST', '/api/auth/register', undefined, credentials)
    assert.equal(registered.statusCode, 201)
    const login = await send('POST', '/api/auth/login', undefined, credentials)
    assert.equal(login.statusCode, 200)
    return { id: registered.json().user.id as string, cookie: String(login.headers['set-cookie']).split(';')[0] }
  }

  const owner = await account('owner')
  await t.test('upgrades the existing auth schema without losing an account or active session', async () => {
    await assert.rejects(requireSchema(db))
    await migrate(db)
    await requireSchema(db)
    const found = await send('GET', '/api/auth/session', owner.cookie)
    assert.equal(found.statusCode, 200)
    assert.equal(found.json().user.id, owner.id)
  })
  const outsider = await account('outsider')
  const editor = await account('editor')
  const commenter = await account('commenter')
  const viewer = await account('viewer')

  async function createWorkspace(cookie: string, name: string) {
    const response = await send('POST', workspacePath, cookie, { name })
    assert.equal(response.statusCode, 201)
    return `${workspacePath}/${response.json().workspace.id}`
  }
  async function createBoard(workspace: string, cookie: string, title: string) {
    const response = await send('POST', `${workspace}/boards`, cookie, { title })
    assert.equal(response.statusCode, 201)
    return response.json().board.id as string
  }

  assert.equal((await send('GET', workspacePath)).statusCode, 401)
  assert.equal((await send('POST', workspacePath, owner.cookie, { name: '  ' })).statusCode, 400)
  const ws = await createWorkspace(owner.cookie, 'Studio')
  const otherWs = await createWorkspace(outsider.cookie, 'Outside')
  const boardId = await createBoard(ws, owner.cookie, 'Design')
  const privateId = await createBoard(ws, owner.cookie, 'Private')
  const otherId = await createBoard(otherWs, outsider.cookie, 'Other tenant')
  const board = `/api/boards/${boardId}`
  const grant = (id: string) => `${board}/grants/${id}`

  await t.test('requires a current browser session and same origin on all workspace and board writes', async () => {
    assert.equal((await send('GET', board)).statusCode, 401)
    const bearer = await app.inject({
      url: board, headers: { authorization: `Bearer ${owner.cookie.split('=')[1]}` },
    })
    assert.equal(bearer.statusCode, 401)
    const cases = [
      { method: 'POST', path: workspacePath, payload: { name: 'Rejected' } },
      { method: 'PUT', path: `${ws}/members/${editor.id}` },
      { method: 'PATCH', path: board, payload: { title: 'Rejected' } },
      { method: 'DELETE', path: board },
    ] as const
    for (const { method, path, ...rest } of cases) {
      const denied = await app.inject({
        method, url: path, headers: { cookie: owner.cookie, origin: 'https://untrusted.test' }, ...rest,
      })
      assert.equal(denied.statusCode, 403)
      assert.equal(denied.headers['cache-control'], 'no-store')
    }
    assert.equal((await send('GET', board, owner.cookie)).json().board.title, 'Design')
  })

  await t.test('separates tenants and does not grant board access through workspace membership alone', async () => {
    assert.equal((await send('GET', board, outsider.cookie)).statusCode, 404)
    assert.equal((await send('GET', `${ws}/boards`, outsider.cookie)).statusCode, 404)
    assert.equal((await send('GET', `/api/boards/${otherId}`, owner.cookie)).statusCode, 404)
    assert.equal((await send('PUT', grant(outsider.id), owner.cookie, { role: 'editor' })).statusCode, 404)
    assert.equal((await send('PUT', `${ws}/members/${randomUUID()}`, owner.cookie)).statusCode, 404)
    assert.equal((await send('PUT', `${ws}/members/${editor.id}`, owner.cookie)).statusCode, 204)
    assert.equal((await send('PUT', `${ws}/members/${editor.id}`, owner.cookie)).statusCode, 204)
    assert.equal((await send('GET', workspacePath, editor.cookie)).json().workspaces[0].role, 'member')
    assert.deepEqual((await send('GET', `${ws}/boards`, editor.cookie)).json(), { boards: [] })
    assert.equal((await send('GET', board, editor.cookie)).statusCode, 404)
    assert.equal((await send('POST', `${ws}/boards`, editor.cookie, { title: 'Rejected' })).statusCode, 403)
    assert.equal((await send('DELETE', `${ws}/members/${owner.id.toUpperCase()}`, owner.cookie)).statusCode, 403)
  })

  await t.test('exposes only granted boards and uses one role policy for canvas and discussions', async () => {
    const roles: Record<BoardRole, boolean[]> = {
      owner: [true, true, true, true], editor: [true, true, true, false],
      commenter: [true, false, true, false], viewer: [true, false, false, false],
    }
    const actions: BoardAction[] = ['read', 'editCanvas', 'writeDiscussion', 'manage']
    for (const [person, role] of [[owner, 'owner'], [editor, 'editor'], [commenter, 'commenter'], [viewer, 'viewer']] as const) {
      if (role !== 'owner') {
        assert.equal((await send('PUT', `${ws}/members/${person.id}`, owner.cookie)).statusCode, 204)
        assert.equal((await send('PUT', grant(person.id), owner.cookie, { role })).statusCode, 204)
      }
      const result = await send('GET', board, person.cookie)
      assert.equal(result.statusCode, 200)
      assert.equal(result.json().board.role, role)
      const current = await boardAccess(db, person.id, boardId)
      assert.deepEqual(actions.map(action => allows(current?.role, action)), roles[role])
      const { boards } = (await send('GET', `${ws}/boards`, person.cookie)).json()
      assert.deepEqual(boards.map((item: { id: string }) => item.id), role === 'owner' ? [boardId, privateId] : [boardId])
      if (role !== 'owner') {
        assert.equal((await send('PATCH', board, person.cookie, { title: 'Rejected' })).statusCode, 403)
        assert.equal((await send('PUT', grant(person.id), person.cookie, { role: 'editor' })).statusCode, 403)
      }
    }
    const roster = await send('GET', `${board}/members`, commenter.cookie)
    assert.equal(roster.statusCode, 200)
    assert.deepEqual(roster.json().members.map((m: { label: string }) => m.label), ['commenter', 'editor', 'owner', 'viewer'])
    assert.equal((await send('GET', `${board}/members`, viewer.cookie)).statusCode, 403)
    assert.equal((await send('PUT', grant(editor.id), owner.cookie, { role: 'owner' })).statusCode, 400)
    assert.equal((await send('PATCH', board, owner.cookie, { title: ' Renovated ' })).json().board.title, 'Renovated')
  })

  await t.test('revocation, concurrent membership removal, and board deletion leave no stale grants', async () => {
    assert.equal((await send('PUT', grant(editor.id), owner.cookie, { role: 'viewer' })).statusCode, 204)
    assert.equal((await send('GET', board, editor.cookie)).json().board.role, 'viewer')
    assert.equal((await send('DELETE', grant(viewer.id), owner.cookie)).statusCode, 204)
    assert.equal((await send('GET', board, viewer.cookie)).statusCode, 404)
    const [granted, removed] = await Promise.all([
      send('PUT', grant(commenter.id), owner.cookie, { role: 'editor' }),
      send('DELETE', `${ws}/members/${commenter.id}`, owner.cookie),
    ])
    assert.ok([204, 404].includes(granted.statusCode))
    assert.equal(removed.statusCode, 204)
    assert.equal(await boardAccess(db, commenter.id, boardId), null)
    assert.equal((await send('GET', `${ws}/boards`, commenter.cookie)).statusCode, 404)
    assert.equal((await send('DELETE', board, editor.cookie)).statusCode, 403)
    assert.equal((await send('DELETE', board, owner.cookie)).statusCode, 204)
    assert.equal((await send('GET', board, owner.cookie)).statusCode, 404)
    const { rowCount } = await db.query('SELECT 1 FROM board_grants WHERE board_id = $1', [boardId])
    assert.equal(rowCount, 0)
  })
})
