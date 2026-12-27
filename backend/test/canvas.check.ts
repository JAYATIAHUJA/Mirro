import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { migrate, openDatabase } from '../src/db.ts'
import { objectsOf } from '../src/boards/canvas-model.ts'
import { sessionCookie, sessionDigest } from '../src/auth/sessions.ts'

const origin = 'https://mirro.test'
const rect = { type: 'rect', x: 10, y: 20, w: 100, h: 80, text: 'ABCDE' }
async function until(label: string, check: () => boolean) {
  const deadline = Date.now() + 4000
  while (!check()) {
    assert.ok(Date.now() < deadline, `Timed out: ${label}`)
    await delay(10)
  }
}

test('shared REST and WebSocket canvas on real PostgreSQL', async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  const apps: ReturnType<typeof createApp>[] = []
  const clients: { provider: HocuspocusProvider; doc: Y.Doc }[] = []
  t.after(async () => {
    try {
      for (const { provider, doc } of clients) { provider.destroy(); doc.destroy() }
      for (const app of apps) await app.close()
      await db.end()
    } finally { await pg.stop() }
  })
  await migrate(db)

  async function start(environment: string, enabled: boolean) {
    process.env.NODE_ENV = environment
    process.env.MIRRO_ENABLE_EVAL = enabled ? '1' : '0'
    const app = createApp(db, origin)
    apps.push(app)
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    return { app, address }
  }
  for (const [mode, enabled] of [['production', false], ['test', false]] as const) {
    const { app } = await start(mode, enabled)
    assert.equal((await app.inject({ method: 'POST', url: '/api/eval/session' })).statusCode, 404)
    await app.close()
  }
  let { app, address } = await start('production', true)
  async function evaluate() {
    const response = await app.inject({ method: 'POST', url: '/api/eval/session' })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(Object.keys(response.json()).sort(),
      ['board_id', 'commenter_token', 'editor_token', 'owner_token', 'viewer_token'])
    return response.json<{ board_id: string; owner_token: string; editor_token: string; commenter_token: string; viewer_token: string }>()
  }
  const fixture = await evaluate()
  const other = await evaluate()
  const browserSession = await app.inject({ method: 'POST', url: '/api/eval/browser-session',
    headers: { origin, authorization: `Bearer ${fixture.editor_token}` } })
  assert.equal(browserSession.statusCode, 204)
  assert.ok(browserSession.cookies.some(cookie => cookie.name === sessionCookie && cookie.secure && cookie.httpOnly))
  const path = `/api/boards/${fixture.board_id}/objects`
  function rest(method: 'GET' | 'POST' | 'PATCH', token?: string, payload?: object, id?: string) {
    return app.inject({
      method, url: id ? `${path}/${id}` : path, payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })
  }
  const { owner_token: owner, editor_token: editor, commenter_token: commenter, viewer_token: viewer } = fixture
  assert.equal((await rest('GET')).statusCode, 401)
  assert.equal((await rest('GET', other.owner_token)).statusCode, 404)
  assert.equal((await rest('POST', other.owner_token, rect)).statusCode, 404)
  assert.equal((await app.inject({ url: path, headers: { cookie: `${sessionCookie}=${owner}` } })).statusCode, 401)
  assert.equal((await rest('POST', commenter, rect)).statusCode, 403)
  assert.equal((await rest('POST', viewer, rect)).statusCode, 403)
  assert.equal((await rest('POST', owner, { ...rect, h: -1 })).statusCode, 400)
  assert.deepEqual((await rest('GET', viewer)).json(), { objects: [] })
  const created = await rest('POST', owner, rect)
  assert.equal(created.statusCode, 201)
  const { id } = created.json<{ id: string }>()

  function connect(token: string, site = origin, doc = new Y.Doc(), presence = false) {
    let state: number = WebSocket.CONNECTING
    class ClientSocket extends WebSocket {
      constructor(target: string) {
        super(target, { origin: site, headers: { cookie: `${sessionCookie}=${token}` } })
        this.once('open', () => { state = WebSocket.OPEN })
        this.once('close', () => { state = WebSocket.CLOSED })
      }
    }
    const provider = new HocuspocusProvider({
      url: `${address.replace('http:', 'ws:')}/api/sync/${fixture.board_id}`,
      name: fixture.board_id, document: doc, ...(presence ? {} : { awareness: null }), WebSocketPolyfill: ClientSocket, maxAttempts: 1,
    })
    const client = { provider, doc, status: () => state }
    clients.push(client)
    return client
  }

  for (const denied of [connect(other.owner_token), connect(owner, 'https://untrusted.test')]) {
    await until('unknown tenant or origin denied', () => denied.status() === WebSocket.CLOSED)
    assert.equal(denied.provider.synced, false)
    denied.provider.destroy()
  }

  const writer = connect(editor, origin, new Y.Doc(), true)
  const reader = connect(commenter, origin, new Y.Doc(), true)
  await until('both clients synced', () => writer.provider.synced && reader.provider.synced &&
    !writer.provider.hasUnsyncedChanges && !reader.provider.hasUnsyncedChanges)
  writer.provider.setAwarenessField('label', 'not the authenticated display name')
  writer.provider.setAwarenessField('cursor', { x: 34, y: 70 })
  await until('presence travels with a server-derived user label', () => {
    const state = reader.provider.awareness?.getStates().get(writer.doc.clientID)
    return /^eval-/.test(state?.label) && state?.cursor?.x === 34 && state?.cursor?.y === 70
  })
  const record = (client: typeof writer) => objectsOf(client.doc).get(id)!
  assert.equal(record(reader).get('x'), 10)
  const [moved, styled] = await Promise.all([
    rest('PATCH', editor, { x: 31 }, id), rest('PATCH', owner, { fill: '#c0ffee' }, id),
  ])
  assert.deepEqual([moved.statusCode, styled.statusCode], [204, 204])
  await until('concurrent REST changes visible in WebSocket client', () =>
    record(reader).get('x') === 31 && record(reader).get('fill') === '#c0ffee')
  assert.equal((await rest('PATCH', commenter, { x: 90 }, id)).statusCode, 403)
  assert.equal((await rest('PATCH', viewer, { x: 90 }, id)).statusCode, 403)
  ;(record(writer).get('text') as Y.Text).insert(2, 'x')
  await until('WebSocket edits acknowledged and visible to the peer', () =>
    !writer.provider.hasUnsyncedChanges && String(record(reader).get('text')) === 'ABxCDE')
  // Deliberately unauthorized local edits can remain in that client's Y.Doc.
  // Use a separate client so subsequent live assertions observe committed state.
  const readOnlyAttempt = connect(commenter)
  await until('read-only attempt client receives the board', () => readOnlyAttempt.provider.synced &&
    !readOnlyAttempt.provider.hasUnsyncedChanges && Boolean(record(readOnlyAttempt)))
  record(readOnlyAttempt).set('y', 555)
  // A following same-socket sync frame is processed after the attempted write.
  readOnlyAttempt.provider.forceSync()
  assert.ok(readOnlyAttempt.provider.hasUnsyncedChanges)
  await until('reader received a sync reply', () => readOnlyAttempt.provider.unsyncedChanges === 1)
  readOnlyAttempt.provider.destroy()
  const result = (await rest('GET', viewer)).json()
  assert.equal(result.objects[0].y, 20)
  assert.equal(record(writer).get('y'), 20)
  assert.equal(result.objects[0].text, 'ABxCDE')

  for (const type of ['sticky', 'ellipse', 'text', 'frame', 'connector']) {
    const shape = type === 'connector'
      ? { type, text: '', start: { kind: 'free', x: 0, y: 0 }, end: { kind: 'free', x: 10, y: 10 } }
      : { ...rect, type }
    assert.equal((await rest('POST', owner, shape)).statusCode, 201)
  }
  // Trigger automatic compaction while both connections remain active.
  for (let n = 0; n < 58; n++) assert.equal((await rest('PATCH', editor, { x: 100 + n }, id)).statusCode, 204)
  const { rows: [head] } = await db.query(`
    SELECT covered_seq, snapshot IS NOT NULL AS snap FROM board_documents WHERE board_id = $1
  `, [fixture.board_id])
  assert.deepEqual(head, { covered_seq: '64', snap: true })
  await db.query('DELETE FROM sessions WHERE token_digest = $1', [sessionDigest(editor)])
  await rest('PATCH', owner, { y: 22 }, id)
  await until('revoked socket no longer receives board data', () => writer.status() === WebSocket.CLOSED)
  assert.equal(record(writer).get('y'), 20)
  assert.equal((await rest('PATCH', editor, { y: 123 }, id)).statusCode, 401)
  const geometryConnector = await rest('POST', owner, { type: 'connector', x: 7, y: 11, w: 40, h: 60, text: 'geometry' })
  assert.equal(geometryConnector.statusCode, 201)
  const { id: line } = geometryConnector.json<{ id: string }>()
  assert.equal((await rest('PATCH', owner, { x: 13, h: 0 }, line)).statusCode, 204)
  await until('geometry connector moved live', () => (objectsOf(reader.doc).get(line)?.get('start') as { x: number })?.x === 13)
  const expected = (await rest('GET', viewer)).json()
  assert.deepEqual(expected.objects.find((object: { id: string }) => object.id === line), {
    id: line, type: 'connector', text: 'geometry', x: 13, y: 11, w: 40, h: 0,
    start: { kind: 'free', x: 13, y: 11 }, end: { kind: 'free', x: 53, y: 11 },
  })
  const checkpoint = await app.inject({
    method: 'POST', url: `/api/boards/${fixture.board_id}/versions`, payload: { label: 'Before editing' },
    headers: { origin, cookie: `${sessionCookie}=${owner}` },
  })
  assert.equal(checkpoint.statusCode, 201)
  const versionId = checkpoint.json().version.id
  const versionsPath = `/api/boards/${fixture.board_id}/versions`
  const history = (method: 'GET' | 'POST', token: string, suffix = '') => app.inject({
    method, url: `${versionsPath}${suffix}`, headers: { origin, cookie: `${sessionCookie}=${token}` },
  })
  assert.equal((await history('GET', viewer)).json().versions.length, 2)
  assert.equal((await history('POST', viewer, `/${versionId}/restore`)).statusCode, 403)
  assert.equal((await history('GET', other.owner_token)).statusCode, 404)
  assert.equal((await rest('PATCH', owner, { y: 24 }, id)).statusCode, 204)
  await until('peer receives pre-restore edit', () => record(reader).get('y') === 24)
  assert.deepEqual((await history('POST', owner, `/${versionId}/restore`)).json(), { restored: true })
  await until('peer receives restore', () => record(reader).get('y') === 22)
  assert.equal((await history('GET', viewer)).json().versions[0].kind, 'before_restore')
  reader.provider.destroy()
  writer.provider.destroy()
  await app.close()

  ;({ app, address } = await start('test', false))
  assert.deepEqual((await rest('GET', viewer)).json(), expected)
  const fresh = connect(viewer)
  await until('fresh connection reconstructs snapshot and tail', () => fresh.provider.synced && record(fresh)?.get('y') === 22)
  assert.equal(record(fresh).get('x'), 157)
  assert.equal(String(record(fresh).get('text')), 'ABxCDE')

  const offline = connect(owner)
  await until('owner is ready for offline editing', () => offline.provider.synced && !offline.provider.hasUnsyncedChanges)
  offline.provider.disconnect()
  await until('owner socket disconnected', () => offline.status() === WebSocket.CLOSED)
  const offlineText = record(offline).get('text') as Y.Text
  offlineText.insert(3, '!')
  assert.equal((await rest('PATCH', owner, { text: 'ABxCE' }, id)).statusCode, 204)
  await offline.provider.connect()
  await until('reconnect commits and combines insertion and deletion', () =>
    offline.provider.synced && !offline.provider.hasUnsyncedChanges &&
    offlineText.toString() === 'ABx!CE' && String(record(fresh).get('text')) === 'ABx!CE')

  await db.query('ALTER TABLE board_updates ADD CONSTRAINT reject_append CHECK (false) NOT VALID')
  try {
    assert.equal((await rest('PATCH', owner, { y: 333 }, id)).statusCode, 500)
    assert.equal(record(fresh).get('y'), 22)
    assert.equal((await rest('GET', viewer)).json().objects.find((object: { id: string }) => object.id === id).y, 22)
  } finally {
    await db.query('ALTER TABLE board_updates DROP CONSTRAINT reject_append')
  }
  assert.equal((await rest('PATCH', owner, { y: 23 }, id)).statusCode, 204)
  await until('peer receives a successful write after rollback', () => record(fresh).get('y') === 23)

  const editors = Array.from({ length: 12 }, () => connect(owner))
  await until('twelve editors are ready concurrently', () => editors.every(({ provider }) => provider.synced && !provider.hasUnsyncedChanges))
  for (const [i, client] of editors.entries()) {
    const text = record(client).get('text') as Y.Text
    text.insert(0, `[${i}]`)
  }
  const markers = Array.from({ length: editors.length }, (_, i) => `[${i}]`)
  await until('twelve concurrent edits reach every editor with no lost inserts', () => {
    const projected = String(record(fresh).get('text'))
    return markers.every(marker => projected.includes(marker)) &&
      editors.every(client => String(record(client).get('text')) === projected && !client.provider.hasUnsyncedChanges)
  })

  const redis = process.env.MIRRO_REDIS_TEST_URL
  if (redis) {
    process.env.MIRRO_REDIS_URL = redis
    try {
      const replicaA = await start('test', false)
      const replicaB = await start('test', false)
      address = replicaA.address
      const alice = connect(owner)
      address = replicaB.address
      const bob = connect(owner)
      await until('two Redis replicas have connected writers', () => alice.provider.synced && bob.provider.synced)
      record(alice).set('x', 841)
      record(bob).set('y', 842)
      await until('both replicas receive the durable cross-instance changes', () =>
        [alice, bob].every(client => record(client).get('x') === 841 && record(client).get('y') === 842))
    } finally { delete process.env.MIRRO_REDIS_URL }
  }
})
