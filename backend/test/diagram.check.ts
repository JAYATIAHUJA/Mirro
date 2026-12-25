import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { validateDiagram } from '../src/ai/diagram-contract.ts'
import { layoutDiagram } from '../src/ai/diagram-edit.ts'
import { ollamaProvider } from '../src/ai/provider.ts'
import { claimAiJob, runAiJob } from '../src/ai/worker.ts'
import { sessionCookie } from '../src/auth/sessions.ts'
import { project } from '../src/boards/canvas-model.ts'
import { migrate, openDatabase } from '../src/db.ts'

const prompt = 'Draw a scalable URL shortener architecture with an API gateway, application servers, Redis cache, PostgreSQL and analytics workers.'
const brainstormPrompt = 'Brainstorm a repair cafe: connect volunteer onboarding to the welcome desk, and list a standalone tool library idea.'
const architecture = {
  title: 'Scalable URL shortener',
  nodes: [['gateway', 'API Gateway'], ['server', 'Application servers'], ['redis', 'Redis cache'],
    ['pg', 'PostgreSQL'], ['analytics', 'Analytics workers']].map(([id, label]) => ({ id, label, shape: 'rect' })),
  edges: [
    { from: 'gateway', to: 'server', label: 'Route request' }, { from: 'server', to: 'redis', label: 'Read cache' },
    { from: 'server', to: 'pg', label: 'Persist URL' }, { from: 'server', to: 'analytics', label: 'Publish click event' },
  ],
}
const brainstorm = { title: 'Repair cafe', nodes: [
  { id: 'volunteer', label: 'Volunteer onboarding', shape: 'sticky' },
  { id: 'welcome', label: 'Welcome desk', shape: 'rect' },
  { id: 'library', label: 'Tool library', shape: 'ellipse' },
], edges: [{ from: 'volunteer', to: 'welcome', label: 'Staff' }] }
const signal = new AbortController().signal

test('diagram validation and layout are bounded and stable, including islands and cycles', () => {
  const layoutOf = (input: unknown) => {
    const graph = validateDiagram(input)
    assert.ok(graph)
    return layoutDiagram(graph, 'stable', [])
  }
  const normal = layoutOf(architecture)
  assert.deepEqual(normal, layoutOf({ ...architecture, nodes: [...architecture.nodes].reverse(), edges: [...architecture.edges].reverse() }))
  assert.ok(layoutOf(brainstorm).some(item => item.text === 'Tool library' && item.type === 'ellipse'))
  assert.equal(layoutOf({ ...brainstorm, edges: [...brainstorm.edges, { from: 'welcome', to: 'volunteer', label: 'Feedback' }] }).length, 6)
  for (const altered of [
    { ...architecture, nodes: [...architecture.nodes, architecture.nodes[0]] },
    { ...architecture, nodes: Array.from({ length: 19 }, (_, i) => ({ id: `node${i}`, label: 'Node', shape: 'rect' })) },
    { ...architecture, edges: Array(37).fill(architecture.edges[0]) },
    { ...architecture, edges: [...architecture.edges, architecture.edges[0]] },
    { ...architecture, edges: [{ from: 'gateway', to: 'missing', label: 'Unknown' }] },
    { ...architecture, nodes: [{ id: 'n', label: 'Item', shape: 'script' }] },
    { ...architecture, nodes: [{ id: 'n', label: '<script>run()</script>', shape: 'rect' }] },
    { ...architecture, nodes: [{ id: 'n', label: 'Item', shape: 'rect', x: 20 }] },
    { ...architecture, edges: [{ from: 'gateway', to: 'gateway', label: 'Self' }] },
    { ...architecture, operations: [] },
  ]) assert.equal(validateDiagram(altered), null)
})

test('live Ollama generates a URL-shortener graph', { skip: process.env.MIRRO_AI_LIVE_TEST !== '1', timeout: 95_000 }, async () => {
  const provider = ollamaProvider()
  assert.ok(provider)
  const graph = validateDiagram(await provider.summarize({ scope: 'prompt', prompt, objects: [], omitted: 0, shortened: 0 },
    AbortSignal.timeout(90_000), 'diagram'))
  assert.ok(graph)
  const labels = graph.nodes.map(node => node.label).join(' ')
  for (const term of [/gateway/i, /application|app server/i, /redis/i, /postgres/i, /analytics/i]) assert.match(labels, term)
  assert.ok(graph.edges.length >= 4)
})

test('diagram jobs, placement and undo/redo through PostgreSQL and a connected collaborator', { timeout: 90_000 }, async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  const origin = 'https://mirro.test'
  process.env.NODE_ENV = 'test'
  process.env.MIRRO_ENABLE_EVAL = '1'
  const app = createApp(db, origin, {}, true)
  let expected = prompt
  let result: unknown = architecture
  let captured: unknown
  const inference = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const request = JSON.parse(raw)
    captured = JSON.parse(request.messages[1].content)
    if (!request.format?.properties?.nodes || request.tools || JSON.stringify(captured) !== JSON.stringify({ description: expected })) {
      res.writeHead(400).end()
      return
    }
    res.end(JSON.stringify({ done: true, done_reason: 'stop', message: { content: JSON.stringify(result) } }))
  })
  await new Promise<void>(resolve => inference.listen(0, '127.0.0.1', resolve))
  let client: HocuspocusProvider | undefined
  const doc = new Y.Doc()
  t.after(async () => {
    client?.destroy()
    doc.destroy()
    inference.closeAllConnections()
    await new Promise<void>(resolve => inference.close(() => resolve()))
    try { await app.close(); await db.end() } finally { await pg.stop() }
  })
  await migrate(db)
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const fixture = (await app.inject({ method: 'POST', url: '/api/eval/session' })).json()
  const { board_id, owner_token, editor_token, viewer_token } = fixture
  const board = `/api/boards/${board_id}`
  const post = (path: string, payload: object, token = owner_token, site = origin) =>
    app.inject({ method: 'POST', url: `${board}/${path}`, payload, headers: { origin: site, cookie: `${sessionCookie}=${token}` } })
  const queue = (description: string) => ({ request_id: randomUUID(), selected_ids: [], kind: 'diagram', prompt: description })
  const apply = (id: string, action: string, revision: number, token?: string) => post(`ai-diagrams/${id}/${action}`, { revision }, token)
  const canvas = (method: 'GET' | 'POST' | 'PATCH', payload?: object, id = '') =>
    app.inject({ method, url: `${board}/objects${id ? `/${id}` : ''}`, payload, headers: { authorization: `Bearer ${editor_token}` } })
  const read = async () => (await canvas('GET')).json<{ objects: ReturnType<typeof layoutDiagram> }>().objects
  const seq = async () => BigInt((await db.query('SELECT next_seq FROM board_documents WHERE board_id=$1', [board_id])).rows[0].next_seq)
  const port = inference.address()
  assert.ok(port && typeof port !== 'string')
  const provider = ollamaProvider({ MIRRO_AI_MODEL: 'qwen2.5:3b', MIRRO_AI_URL: `http://127.0.0.1:${port.port}` })!
  const run = async () => {
    const job = await claimAiJob(db)
    assert.ok(job && job.kind === 'diagram')
    await runAiJob(db, provider, job, signal)
    assert.deepEqual(captured, { description: expected })
  }

  assert.equal((await post('ai-jobs', queue(' '))).statusCode, 422)
  assert.equal((await post('ai-jobs', queue(prompt), viewer_token)).statusCode, 403)
  const request = queue(prompt)
  const queued = await post('ai-jobs', request)
  assert.equal(queued.statusCode, 202, queued.body)
  const id = queued.json().job.id
  assert.equal((await post('ai-jobs', request)).json().job.id, id)
  assert.equal((await post('ai-jobs', { ...request, prompt: 'Changed description' })).statusCode, 409)
  await run()
  assert.equal((await apply(id, 'apply', 0, editor_token)).statusCode, 404)
  assert.equal((await apply(id, 'apply', 0, viewer_token)).statusCode, 403)
  assert.equal((await post(`ai-diagrams/${id}/apply`, { revision: 0 }, owner_token, 'https://other.test')).statusCode, 403)

  // A collaborator adds an obstacle after proposal generation but before Apply.
  assert.equal((await canvas('POST', { type: 'sticky', text: 'Concurrent note', x: 10, y: 10, w: 220, h: 160 })).statusCode, 201)
  const original = await read()
  let synced = false
  class ClientSocket extends WebSocket {
    constructor(target: string) { super(target, { origin, headers: { cookie: `${sessionCookie}=${editor_token}` } }) }
  }
  client = new HocuspocusProvider({ url: `${address.replace('http:', 'ws:')}/api/sync/${board_id}`, name: board_id,
    document: doc, awareness: null, WebSocketPolyfill: ClientSocket, onSynced: ({ state }) => { synced = state } })
  async function until(predicate: () => boolean) {
    const deadline = Date.now() + 5000
    while (!predicate() && Date.now() < deadline) await delay(10)
    assert.ok(predicate())
  }
  await until(() => synced)
  const before = await seq()
  for (const reply of await Promise.all([apply(id, 'apply', 0), apply(id, 'apply', 0)])) {
    assert.equal(reply.statusCode, 200, reply.body)
    assert.equal(reply.json().edit_revision, 1)
  }
  assert.equal(await seq(), before + 1n)
  const applied = await read()
  const added = applied.filter(item => item.id !== original[0].id)
  assert.equal(added.length, 10)
  const frame = added.find(item => item.type === 'frame')!
  assert.equal(frame.text, architecture.title)
  assert.ok(Number(frame.x) >= 230 || Number(frame.y) >= 170)
  const connector = added.find(item => item.type === 'connector')!
  for (const edge of added.filter(item => item.type === 'connector')) {
    const semantic = architecture.edges.find(item => item.label === edge.text)!
    const nodeId = (key: string) => added.find(item => item.text === architecture.nodes.find(n => n.id === key)?.label)!.id
    assert.equal((edge.start as { targetId: string }).targetId, nodeId(semantic.from))
    assert.equal((edge.end as { targetId: string }).targetId, nodeId(semantic.to))
    assert.equal(edge.arrowHead, 'end')
  }
  assert.deepEqual(applied.find(item => item.id === original[0].id), original[0])
  await until(() => project(doc).length === applied.length)
  assert.equal((await apply(id, 'undo', 1)).statusCode, 200)
  assert.equal((await apply(id, 'undo', 1)).statusCode, 200)
  assert.equal(await seq(), before + 2n)
  assert.deepEqual(await read(), original)
  await until(() => project(doc).length === original.length)
  assert.equal((await apply(id, 'redo', 2)).statusCode, 200)
  assert.equal((await apply(id, 'redo', 2)).statusCode, 200)
  assert.equal((await apply(id, 'undo', 1)).statusCode, 409)
  assert.equal(await seq(), before + 3n)
  assert.deepEqual(await read(), applied)
  await until(() => project(doc).length === applied.length)
  assert.equal((await canvas('PATCH', { text: 'Collaborator renamed this relation' }, connector.id)).statusCode, 204)
  const changed = await read()
  assert.equal((await apply(id, 'undo', 3)).statusCode, 409)
  assert.deepEqual(await read(), changed)

  expected = brainstormPrompt
  result = { ...brainstorm, edges: [{ from: 'missing', to: 'welcome', label: '' }] }
  const bad = (await post('ai-jobs', queue(expected))).json().job.id
  await run()
  assert.equal((await db.query('SELECT error_code FROM ai_jobs WHERE id=$1', [bad])).rows[0].error_code, 'invalid_output')
  assert.equal((await apply(bad, 'apply', 0)).statusCode, 409)
  result = brainstorm
  const good = (await post('ai-jobs', queue(expected))).json().job.id
  await run()
  assert.equal((await apply(good, 'apply', 0)).statusCode, 200)
  const diagram = (await read()).filter(item => item.id.startsWith(`ai-diagram-${good}`))
  assert.equal(diagram.length, 5)
  assert.ok(diagram.some(item => item.text === 'Tool library'))
  assert.equal((await apply(good, 'undo', 1)).statusCode, 200)
  const at = diagram.find(item => item.type === 'frame')!
  assert.equal((await canvas('POST', { type: 'sticky', text: 'Occupies original diagram space', x: at.x, y: at.y, w: 50, h: 50 })).statusCode, 201)
  assert.equal((await apply(good, 'redo', 2)).statusCode, 422)
  assert.ok(!(await read()).some(item => item.id === at.id))
})
