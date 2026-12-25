import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { createApp } from '../src/app.ts'
import { ollamaProvider } from '../src/ai/provider.ts'
import { claimAiJob, runAiJob } from '../src/ai/worker.ts'
import { validateClusters, type Context, type Theme } from '../src/ai/contracts.ts'
import { sessionCookie } from '../src/auth/sessions.ts'
import { objectsOf, project } from '../src/boards/canvas-model.ts'
import { migrate, openDatabase } from '../src/db.ts'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'

const boards = [
  [{ label: 'Offline access', notes: ['Save a draft on the train without Wi-Fi', 'Queue changes until the network returns'] },
    { label: 'Workspace navigation', notes: ['Pin frequently used boards to the top', 'Find old project canvases by title'] }],
  [{ label: 'Release confidence', notes: ['Missed flaky checkout tests before shipping', 'Add a smoke test to the deploy checklist'] },
    { label: 'Team handoffs', notes: ['Customer escalations had no clear owner', 'Write down who takes each follow-up before leaving'] }],
]
const origin = 'https://mirro.test'
const signal = new AbortController().signal

test('clustering rejects missing, duplicate, and foreign IDs, arbitrary coordinates and invalid labels', () => {
  const testCases = [
    [{ label: 'Missing', note_ids: ['a'] }],
    [{ label: 'Duplicate', note_ids: ['a', 'a'] }],
    [{ label: 'Foreign', note_ids: ['a', 'x'] }],
    [{ label: 'Coordinates', note_ids: ['a', 'b'], x: 42 }],
    [{ label: '', note_ids: ['a', 'b'] }],
    [{ label: 'a', note_ids: ['a'] }, { label: 'A', note_ids: ['b'] }],
  ]
  for (const themes of testCases) assert.equal(validateClusters({ themes }, ['a', 'b']), null)
})

test('live Ollama clusters synthetic brainstorm and retrospective notes', {
  skip: process.env.MIRRO_AI_LIVE_TEST !== '1', timeout: 185_000,
}, async () => {
  const provider = ollamaProvider()
  assert.ok(provider)
  for (const board of boards) {
    const objects = board.flatMap((theme, i) => theme.notes.map((text, j) => ({ id: `note-${i}-${j}`, type: 'sticky', text })))
    const output = validateClusters(await provider.summarize({ scope: 'selection', objects, omitted: 0, shortened: 0 },
      AbortSignal.timeout(90_000), 'cluster'), objects.map(item => item.id))
    assert.ok(output)
    assert.equal(output.themes.length, 2)
    for (let i = 0; i < board.length; i++) {
      const matching: Theme | undefined = output.themes.find(theme => theme.note_ids.includes(`note-${i}-0`))
      assert.deepEqual(matching?.note_ids, [`note-${i}-0`, `note-${i}-1`])
      assert.match(matching.label, (board === boards[0]
        ? [/offline|connect|network|sync|draft/i, /navigation|search|organiz|find|board/i]
        : [/release|deploy|test|quality/i, /handoff|owner|accountab|responsib|follow.up/i])[i])
    }
  }
})

test('cluster, apply and undo through PostgreSQL and the live Yjs room', { timeout: 90_000 }, async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  process.env.NODE_ENV = 'test'
  process.env.MIRRO_ENABLE_EVAL = '1'
  const app = createApp(db, origin, {}, true)
  const clients: { provider: HocuspocusProvider; doc: Y.Doc }[] = []
  let received: Context | undefined
  let themes: unknown
  const inference = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const wire = JSON.parse(body)
    received = JSON.parse(wire.messages[1].content)
    if (!wire.format.properties.themes || wire.tools) return response.writeHead(400).end()
    response.end(JSON.stringify({ done: true, done_reason: 'stop', message: { content: JSON.stringify({ themes }) } }))
  })
  await new Promise<void>(resolve => inference.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    for (const { provider, doc } of clients) { provider.destroy(); doc.destroy() }
    inference.closeAllConnections()
    await new Promise<void>(resolve => inference.close(() => resolve()))
    try { await app.close(); await db.end() } finally { await pg.stop() }
  })
  await migrate(db)
  const port = inference.address()
  assert.ok(port && typeof port !== 'string')
  const provider = ollamaProvider({ MIRRO_AI_MODEL: 'qwen2.5:3b', MIRRO_AI_URL: `http://127.0.0.1:${port.port}` })!
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const fixture = await app.inject({ method: 'POST', url: '/api/eval/session' })
  assert.equal(fixture.statusCode, 200)
  const { board_id, owner_token, editor_token, viewer_token } = fixture.json()
  const base = `/api/boards/${board_id}`
  const call = (path: string, token = owner_token, payload?: object, site = origin) => app.inject({
    method: 'POST', url: `${base}/ai-jobs${path}`, payload, headers: { origin: site, cookie: `${sessionCookie}=${token}` },
  })
  const rest = (method: 'GET' | 'POST' | 'PATCH', path = '', payload?: object) => app.inject({
    method, url: `${base}/objects${path}`, payload, headers: { authorization: `Bearer ${editor_token}` },
  })
  const create = async (text: string, x: number, y = 40) => {
    const response = await rest('POST', '', { type: 'sticky', text, x, y, w: 180, h: 120, fill: '#123abc', fontSize: 20 })
    assert.equal(response.statusCode, 201)
    return response.json<{ id: string }>().id
  }
  const read = async () => (await rest('GET')).json<{ objects: Array<Record<string, unknown> & { id: string }> }>().objects
  const submissions = (ids: string[]) => ({ request_id: randomUUID(), selected_ids: ids, kind: 'cluster' })
  const enqueue = async (ids: string[]) => {
    const response = await call('', owner_token, submissions(ids))
    assert.equal(response.statusCode, 202, response.body)
    return response.json().job.id as string
  }
  const execute = async () => {
    const job = await claimAiJob(db)
    assert.ok(job)
    await runAiJob(db, provider, job, signal)
  }
  const untouched = await create('Not part of this activity', 50, 50)
  const doc = new Y.Doc()
  let synced = false
  class ClientSocket extends WebSocket {
    constructor(target: string) { super(target, { origin, headers: { cookie: `${sessionCookie}=${editor_token}` } }) }
  }
  const client = new HocuspocusProvider({ url: `${address.replace('http:', 'ws:')}/api/sync/${board_id}`, name: board_id,
    document: doc, awareness: null, WebSocketPolyfill: ClientSocket, onSynced: ({ state }) => { synced = state } })
  clients.push({ provider: client, doc })
  async function until(check: () => boolean) {
    const deadline = Date.now() + 4500
    while (!check() && Date.now() < deadline) await delay(10)
    assert.ok(check())
  }
  await until(() => synced)
  assert.equal((await call('', owner_token, submissions([]))).statusCode, 422)
  assert.equal((await call('', owner_token, submissions([untouched, 'missing']))).statusCode, 409)
  const selection: string[][] = []
  for (const board of boards) {
    const ids = await Promise.all(board.flatMap(theme => theme.notes.map((note, i) => create(note, 50 + i * 75))))
    selection.push(ids)
    themes = board.map((theme, i) => ({ label: theme.label, note_ids: ids.slice(i * 2, i * 2 + 2) }))
    const id = await enqueue(ids)
    await execute()
    assert.deepEqual(received!.objects.map(note => note.text).sort(), board.flatMap(theme => theme.notes).sort())
    assert.equal(received!.omitted, 0)
    assert.equal((await call(`/${id}/apply`, editor_token)).statusCode, 404)
    assert.equal((await call(`/${id}/apply`, viewer_token)).statusCode, 403)
    assert.equal((await call(`/${id}/apply`, owner_token, undefined, 'https://elsewhere.test')).statusCode, 403)
    assert.equal((await rest('PATCH', `/${untouched}`, { text: 'Edited concurrently outside selection' })).statusCode, 204)
    const original = await read()
    const updates = async () => (await db.query('SELECT next_seq FROM board_documents WHERE board_id = $1', [board_id])).rows[0].next_seq
    const seq = BigInt(await updates())
    const both = await Promise.all([call(`/${id}/apply`), call(`/${id}/apply`)])
    assert.deepEqual(both.map(reply => reply.statusCode), [200, 200])
    assert.equal(BigInt(await updates()), seq + 1n)
    const current = await read()
    const frames = current.filter(item => item.type === 'frame')
    assert.equal(frames.length, 2)
    const [a, b] = frames
    assert.ok(Number(a.x) + Number(a.w) <= Number(b.x) || Number(b.x) + Number(b.w) <= Number(a.x)
      || Number(a.y) + Number(a.h) <= Number(b.y) || Number(b.y) + Number(b.h) <= Number(a.y))
    for (const note of original) {
      const after = current.find(item => item.id === note.id)!
      if (!ids.includes(note.id)) assert.deepEqual(after, note)
      else {
        const { x: _x, y: _y, frameId: _frame, ...preserved } = after
        const { x: _oldX, y: _oldY, ...before } = note
        assert.deepEqual(preserved, before)
        const frame = frames.find(item => item.id === after.frameId)!
        assert.equal(frame.text, board[Math.floor(ids.indexOf(note.id) / 2)].label)
        assert.ok(Number(after.x) >= Number(frame.x) && Number(after.x) + Number(after.w) <= Number(frame.x) + Number(frame.w))
        assert.ok(Number(after.y) >= Number(frame.y) && Number(after.y) + Number(after.h) <= Number(frame.y) + Number(frame.h))
      }
    }
    await until(() => project(doc).some(item => item.id === frames[0].id))
    assert.equal((await call(`/${id}/undo`, editor_token)).statusCode, 404)
    assert.equal((await rest('PATCH', `/${ids[0]}`, { text: 'Later collaborator text edit' })).statusCode, 204)
    assert.equal((await call(`/${id}/undo`)).statusCode, 200)
    assert.equal((await call(`/${id}/undo`)).statusCode, 200)
    assert.equal((await call(`/${id}/apply`)).json().undone, true)
    const expected = original.map(item => item.id === ids[0] ? { ...item, text: 'Later collaborator text edit' } : item)
    assert.deepEqual(await read(), expected)
    await until(() => !objectsOf(doc).has(frames[0].id))
  }
  const [ids] = selection
  themes = [{ label: 'Invalid', note_ids: [ids[0], ids[0], ...ids.slice(1)] }]
  const invalid = await enqueue(ids)
  await execute()
  assert.equal((await db.query('SELECT error_code FROM ai_jobs WHERE id = $1', [invalid])).rows[0].error_code, 'invalid_output')
  assert.equal((await call(`/${invalid}/apply`)).statusCode, 409)
  themes = [{ label: 'Valid', note_ids: ids }]
  const stale = await enqueue(ids)
  await execute()
  assert.equal((await rest('PATCH', `/${ids[0]}`, { text: 'Changed since proposal' })).statusCode, 204)
  const afterChange = await read()
  assert.equal((await call(`/${stale}/apply`)).statusCode, 409)
  assert.deepEqual(await read(), afterChange)
  const deleted = await enqueue(ids)
  await execute()
  doc.transact(() => objectsOf(doc).delete(ids[0]))
  await until(() => !client.hasUnsyncedChanges)
  assert.equal((await call(`/${deleted}/apply`)).statusCode, 409)
  const [another] = selection.slice(1)
  themes = [{ label: 'Valid', note_ids: another }]
  const conflict = await enqueue(another)
  await execute()
  assert.equal((await call(`/${conflict}/apply`)).statusCode, 200)
  assert.equal((await rest('PATCH', `/${another[0]}`, { x: 4512 })).statusCode, 204)
  const afterMove = await read()
  assert.equal((await call(`/${conflict}/undo`)).statusCode, 409)
  assert.deepEqual(await read(), afterMove)
})
