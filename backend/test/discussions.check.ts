import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import * as Y from 'yjs'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { sessionCookie, sessionUser } from '../src/auth/sessions.ts'
import { objectsOf } from '../src/boards/canvas-model.ts'
import { createCanvasStore } from '../src/boards/canvas-store.ts'
import { migrate, openDatabase } from '../src/db.ts'

const origin = 'https://mirro.test'
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
type Fixture = { board_id: string; owner_token: string; editor_token: string; commenter_token: string; viewer_token: string }

test('discussion and notification transactions on PostgreSQL', async t => {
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

  function send(method: Method, path: string, token?: string, payload?: object, site = origin) {
    return app.inject({ method, url: `/api${path}`, payload,
      headers: { origin: site, ...(token ? { cookie: `${sessionCookie}=${token}` } : {}) } })
  }
  async function fixture() {
    const result = await send('POST', '/eval/session')
    assert.equal(result.statusCode, 200)
    return result.json<Fixture>()
  }
  const { board_id: board, owner_token: owner, editor_token: editor, commenter_token: commenter, viewer_token: viewer } = await fixture()
  const other = await fixture()
  const [ownerId, editorId, commenterId, viewerId, outsiderId] = await Promise.all(
    [owner, editor, commenter, viewer, other.owner_token].map(async token => (await sessionUser(db, token))!.id),
  )
  const base = `/boards/${board}`
  const threads = `${base}/threads`
  const threadId = randomUUID()
  const thread = `${threads}/${threadId}`
  const unread = async (token: string) => {
    const result = await send('GET', '/notifications', token)
    assert.equal(result.statusCode, 200)
    return result.json<{ unread_count: number; next_before: string | null; notifications: {
      board_id: string; thread_id: string; message_id: string; object_id: string; kind: string; read_at: string | null
    }[] }>()
  }
  const sticky = await app.inject({ method: 'POST', url: `/api${base}/objects`, headers: { authorization: `Bearer ${owner}` },
    payload: { type: 'sticky', x: 1, y: 2, w: 60, h: 60, text: 'Object' } })
  assert.equal(sticky.statusCode, 201)
  const object = sticky.json<{ id: string }>().id

  await t.test('enforces roles, current tenant, origin, and actual attachment and mention membership', async () => {
    const payload = { id: threadId, object_id: object, body: 'Can you review?', mention_ids: [editorId, editorId, commenterId] }
    assert.equal((await send('GET', threads)).statusCode, 401)
    assert.equal((await send('GET', threads, other.owner_token)).statusCode, 404)
    assert.equal((await send('POST', threads, viewer, payload)).statusCode, 403)
    assert.equal((await send('POST', threads, other.owner_token, payload)).statusCode, 404)
    assert.equal((await send('POST', threads, commenter, payload, 'https://other.test')).statusCode, 403)
    assert.equal((await send('POST', threads, commenter, { ...payload, object_id: 'missing' })).statusCode, 404)
    assert.equal((await send('POST', threads, commenter, { ...payload, mention_ids: [outsiderId] })).statusCode, 400)
    assert.deepEqual((await send('GET', threads, owner)).json(), { threads: [], next_before: null })
    assert.equal((await send('POST', threads, commenter, payload)).statusCode, 201)
    assert.equal((await send('POST', threads, commenter, payload)).statusCode, 200)
    assert.equal((await send('POST', threads, commenter, { ...payload, body: 'Different' })).statusCode, 409)
    const detail = (await send('GET', thread, viewer)).json()
    assert.equal(detail.thread.object_deleted, false)
    assert.deepEqual(detail.messages.map((m: { mention_ids: string[] }) => m.mention_ids), [[editorId, commenterId].sort()])
    const inbox = await unread(editor)
    assert.equal(inbox.unread_count, 1)
    assert.deepEqual(inbox.notifications.map(n => [n.kind, n.board_id, n.thread_id, n.object_id]),
      [['mention', board, threadId, object]])
    assert.equal((await unread(commenter)).unread_count, 0)
    assert.equal((await unread(other.owner_token)).unread_count, 0)
    assert.equal((await send('GET', `/boards/${other.board_id}/threads/${threadId}`, other.owner_token)).statusCode, 404)
  })

  const editorReply = randomUUID()
  await t.test('keeps concurrent replies, deduplicates deliveries, and persists inbox state across app restart', async () => {
    const reply = { id: editorReply, body: 'Editor reply', mention_ids: [commenterId, viewerId] }
    const responses = await Promise.all([
      send('POST', `${thread}/replies`, editor, reply),
      send('POST', `${thread}/replies`, editor, reply),
      send('POST', `${thread}/replies`, owner, { id: randomUUID(), body: 'Owner reply' }),
    ])
    assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 201, 201])
    assert.equal((await send('POST', `${thread}/replies`, viewer, { id: randomUUID(), body: 'Cannot write' })).statusCode, 403)
    const detail = (await send('GET', thread, commenter)).json()
    assert.deepEqual(detail.messages.map((m: { body: string }) => m.body).sort(),
      ['Can you review?', 'Editor reply', 'Owner reply'])
    const inbox = await unread(commenter)
    assert.equal(inbox.unread_count, 2)
    assert.equal(inbox.notifications.find(n => n.message_id === editorReply)?.kind, 'mention')
    assert.equal((await unread(viewer)).unread_count, 1)
    assert.equal((await unread(editor)).notifications.some(n => n.message_id === editorReply), false)
    const readPath = `/notifications/${board}/${editorReply}/read`
    assert.equal((await send('PUT', readPath, editor)).statusCode, 404)
    assert.equal((await send('PUT', readPath, commenter, undefined, 'https://other.test')).statusCode, 403)
    assert.equal((await send('PUT', readPath, commenter)).statusCode, 204)
    const beforeRestart = await unread(commenter)
    assert.equal(beforeRestart.unread_count, 1)
    assert.ok(beforeRestart.notifications.find(n => n.message_id === editorReply)?.read_at)
    await app.close()
    app = createApp(db, origin)
    assert.deepEqual(await unread(commenter), beforeRestart)
    assert.equal((await send('PUT', readPath, commenter)).statusCode, 204)
    assert.deepEqual(await unread(commenter), beforeRestart)
  })

  await t.test('enforces resolution permissions and reattaches history only when the object ID returns', async () => {
    const second = randomUUID()
    assert.equal((await send('POST', threads, owner, { id: second, object_id: object, body: 'Owner thread' })).statusCode, 201)
    assert.equal((await send('PATCH', `${threads}/${second}`, commenter, { resolved: true })).statusCode, 403)
    assert.equal((await send('PATCH', thread, viewer, { resolved: true })).statusCode, 403)
    assert.equal((await send('PATCH', thread, commenter, { resolved: true })).statusCode, 204)
    assert.equal((await send('GET', thread, viewer)).json().thread.resolved_by, commenterId)
    assert.equal((await send('POST', `${thread}/replies`, owner, { id: randomUUID(), body: 'Closed' })).statusCode, 409)
    assert.equal((await send('PATCH', thread, editor, { resolved: false })).statusCode, 204)
    assert.equal((await send('GET', thread, viewer)).json().thread.resolved_at, null)

    const canvas = createCanvasStore(db, () => assert.fail('Unexpected canvas fence'))
    const saved = await canvas.run(board, owner, 'editCanvas', doc => {
      const objects = objectsOf(doc)
      const record = objects.get(object)!.toJSON()
      objects.delete(object)
      return record
    })
    assert.equal((await send('GET', thread, viewer)).json().thread.object_deleted, true)
    assert.equal((await send('GET', threads, commenter)).json().threads.every((item: { object_deleted: boolean }) => item.object_deleted), true)
    assert.equal((await send('POST', threads, owner, { id: randomUUID(), object_id: object, body: 'Missing' })).statusCode, 404)
    assert.equal((await send('POST', `${thread}/replies`, owner, { id: randomUUID(), body: 'History stays' })).statusCode, 201)
    assert.equal((await unread(commenter)).notifications[0].object_id, object)
    await canvas.run(board, owner, 'editCanvas', doc => {
      const { text, ...fields } = saved
      const restored = new Y.Map<unknown>(Object.entries(fields))
      restored.set('text', new Y.Text(text))
      objectsOf(doc).set(object, restored)
    })
    assert.equal((await send('GET', thread, viewer)).json().thread.object_deleted, false)
    assert.equal((await send('GET', thread, viewer)).json().messages.length, 4)
  })

  await t.test('rolls back replies with failed notification writes and hides revoked inbox entries', async () => {
    const reply = { id: randomUUID(), body: 'Roll back on notification failure', mention_ids: [viewerId] }
    await db.query('ALTER TABLE discussion_notifications ADD CONSTRAINT inject_failure CHECK (false) NOT VALID')
    try {
      assert.equal((await send('POST', `${thread}/replies`, owner, reply)).statusCode, 500)
      assert.equal((await send('GET', thread, viewer)).json().messages.some((m: { id: string }) => m.id === reply.id), false)
    } finally { await db.query('ALTER TABLE discussion_notifications DROP CONSTRAINT inject_failure') }
    assert.equal((await send('POST', `${thread}/replies`, owner, reply)).statusCode, 201)
    assert.ok((await unread(viewer)).notifications.some(n => n.message_id === reply.id))
    assert.equal((await send('DELETE', `${base}/grants/${viewerId}`, owner)).statusCode, 204)
    assert.equal((await send('GET', thread, viewer)).statusCode, 404)
    assert.deepEqual(await unread(viewer), { unread_count: 0, next_before: null, notifications: [] })
    assert.equal((await send('PUT', `/notifications/${board}/${reply.id}/read`, viewer)).statusCode, 404)
    assert.equal((await send('POST', `${thread}/replies`, owner, { id: randomUUID(), body: 'No longer a board member', mention_ids: [viewerId] })).statusCode, 400)
    assert.notEqual(ownerId, commenterId)
  })

  await t.test('pages replies and inbox entries without skipping or repeating IDs', async () => {
    const ids = Array.from({ length: 51 }, () => randomUUID())
    for (const id of ids) {
      assert.equal((await send('POST', `${thread}/replies`, owner, { id, body: 'Page test' })).statusCode, 201)
    }
    const first = (await send('GET', thread, commenter)).json()
    const older = (await send('GET', `${thread}?before=${first.next_before}`, commenter)).json()
    const seen = [...older.messages, ...first.messages].map((message: { id: string }) => message.id)
    assert.equal(first.messages.length, 50)
    assert.equal(older.next_before, null)
    assert.deepEqual(seen.slice(-ids.length), ids)
    assert.equal(new Set(seen).size, seen.length)

    const recent = await unread(commenter)
    const previousResponse = await send('GET', `/notifications?before=${recent.next_before}`, commenter)
    assert.equal(previousResponse.statusCode, 200)
    const previous = previousResponse.json()
    const notices = [...recent.notifications, ...previous.notifications].map(notice => notice.message_id)
    assert.equal(recent.notifications.length, 50)
    assert.equal(previous.next_before, null)
    assert.equal(previous.unread_count, recent.unread_count)
    assert.deepEqual(notices.slice(0, ids.length), [...ids].reverse())
    assert.equal(new Set(notices).size, notices.length)
  })

  await t.test('delivers committed changes over an authenticated stream without leaking to another tenant', async () => {
    const address = await app.listen({ port: 0, host: '127.0.0.1' })
    const endpoint = `${address}/api/discussion-events`
    assert.equal((await fetch(endpoint)).status, 401)
    assert.equal((await fetch(endpoint, { headers: {
      cookie: `${sessionCookie}=${commenter}`, origin: 'https://other.test',
    } })).status, 403)
    const abort = new AbortController()
    const stream = async (token: string) => {
      const response = await fetch(endpoint, { headers: { cookie: `${sessionCookie}=${token}` }, signal: abort.signal })
      assert.equal(response.status, 200)
      const reader = response.body!.getReader()
      const next = async () => new TextDecoder().decode((await reader.read()).value)
      assert.match(await next(), /event: ready/)
      return next
    }
    try {
      const [receive, outside] = await Promise.all([stream(commenter), stream(other.owner_token)])
      const reply = { id: randomUUID(), body: 'Live reply' }
      assert.equal((await send('POST', `${thread}/replies`, owner, reply)).statusCode, 201)
      assert.equal(await Promise.race([receive(), new Promise(resolve => setTimeout(resolve, 1500, 'timeout'))]),
        `event: change\ndata: ${board}\n\n`)
      assert.ok((await send('GET', thread, commenter)).json().messages.some((m: { id: string }) => m.id === reply.id))
      assert.equal(await Promise.race([
        outside().then(() => 'leaked'),
        new Promise(resolve => setTimeout(resolve, 150, 'quiet')),
      ]), 'quiet')
    } finally { abort.abort() }
  })
})
