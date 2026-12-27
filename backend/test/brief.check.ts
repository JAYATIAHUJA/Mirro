import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { validateBrief } from '../src/ai/brief-contract.ts'
import { type Context } from '../src/ai/contracts.ts'
import { ollamaProvider, type ProviderMetrics } from '../src/ai/provider.ts'
import { claimAiJob, runAiJob, startAiWorker } from '../src/ai/worker.ts'
import { sessionCookie } from '../src/auth/sessions.ts'
import { objectsOf } from '../src/boards/canvas-model.ts'
import { migrate, openDatabase } from '../src/db.ts'

const notes = ['Decision: Keep offline drafts in the first release.',
  'Action: Write sync tests. Owner: Priya. Deadline: Friday.',
  'Open question: How do we resolve conflicting renames?', 'Theme: Offline editing on unreliable networks.']
const ctx: Context = { scope: 'board', omitted: 0, shortened: 0,
  objects: notes.map((text, i) => ({ id: `note-${i}`, type: 'sticky', text })) }
function makeBrief(context: Context) {
  const cite = (note: string) => [{ object_id: context.objects.find(item => item.text === note)!.id, quote: note }]
  return {
    executive_summary: [{ text: 'The release includes offline drafts.', evidence: cite(notes[0]) }],
    themes: [{ text: 'Offline editing', evidence: cite(notes[3]) }],
    decisions: [{ text: 'Keep offline drafts in the first release.', evidence: cite(notes[0]) }],
    open_questions: [{ text: 'How do we resolve conflicting renames?', evidence: cite(notes[2]) }],
    action_items: [{ text: 'Write sync tests.', evidence: cite(notes[1]), owner: 'Priya', deadline: 'Friday' }],
  }
}

test('brief rejects false quotes, unknown IDs, uncited claims, invented assignments or decisions', () => {
  assert.ok(validateBrief(makeBrief(ctx), ctx))
  for (const change of [
    (b: ReturnType<typeof makeBrief>) => { b.themes[0].evidence[0].object_id = 'outside' },
    (b: ReturnType<typeof makeBrief>) => { b.themes[0].evidence[0].quote = 'Fake quote' },
    (b: ReturnType<typeof makeBrief>) => { b.executive_summary[0].evidence = [] },
    (b: ReturnType<typeof makeBrief>) => { b.action_items[0].owner = 'Pri' },
    (b: ReturnType<typeof makeBrief>) => { b.action_items[0].deadline = 'Next week' },
    (b: ReturnType<typeof makeBrief>) => { b.action_items[0].owner = 'Friday' },
    (b: ReturnType<typeof makeBrief>) => { b.decisions[0].text = 'Add a new database' },
  ]) {
    const b = makeBrief(ctx)
    change(b)
    assert.equal(validateBrief(b, ctx), null)
  }
  const withNull = makeBrief(ctx)
  assert.ok(validateBrief({ ...withNull, action_items: [{ ...withNull.action_items[0], owner: null, deadline: null }] }, ctx))
  const proposed = { ...withNull, decisions: [{ text: 'How do we resolve conflicting renames?',
    evidence: [{ object_id: 'note-2', quote: notes[2] }] }] }
  assert.equal(validateBrief(proposed, ctx), null)
})

test('recorded claims cannot borrow labels or use partial assignments', () => {
  const brief = makeBrief(ctx)
  const [decision] = brief.decisions
  const [action] = brief.action_items
  const verifyAction = (text: string, quote = text, truncated?: true) => validateBrief({
    ...brief, action_items: [{ ...action, evidence: [{ object_id: 'note-1', quote }] }],
  }, { ...ctx, objects: ctx.objects.map(item => item.id === 'note-1' ? { ...item, text, truncated } : item) })
  assert.ok(verifyAction('Action: Write sync tests.\nOwner: Priya\nDeadline: Friday'))
  assert.equal(verifyAction('Action: Write sync tests. Action: Schedule a demo. Owner: Priya. Deadline: Friday.'), null)
  assert.equal(verifyAction('Action: Write sync tests. Owner: Priya Shah. Deadline: Friday.'), null)
  assert.equal(verifyAction('Action: Write sync tests. Owner: Priya. Deadline: Friday afternoon.', notes[1].slice(0, -1)), null)
  assert.equal(verifyAction(notes[1], notes[1], true), null)
  const text = 'Open question: Keep offline drafts in the first release? Decision: Defer offline sharing.'
  assert.equal(validateBrief({ ...brief, decisions: [{
    ...decision, text: 'Keep offline drafts in the first release?', evidence: [{ object_id: 'note-0', quote: text }],
  }] }, { ...ctx, objects: [{ ...ctx.objects[0], text }, ...ctx.objects.slice(1)] }), null)
})

async function setup(t: TestContext) {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  const origin = 'https://mirro.test'
  process.env.NODE_ENV = 'test'
  process.env.MIRRO_ENABLE_EVAL = '1'
  const app = createApp(db, origin, {}, true)
  const cleanups: (() => void | Promise<void>)[] = []
  t.after(async () => {
    try {
      for (const cleanup of cleanups) await cleanup()
      await app.close()
      await db.end()
    } finally { await pg.stop() }
  })
  await migrate(db)
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const fixture = (await app.inject({ method: 'POST', url: '/api/eval/session' })).json()
  const { board_id, owner_token, editor_token, viewer_token } = fixture
  const base = `/api/boards/${board_id}`
  const cookies = (token: string) => ({ cookie: `${sessionCookie}=${token}`, origin })
  const post = (suffix: string, payload?: object, token = owner_token) =>
    app.inject({ method: 'POST', url: `${base}/${suffix}`, payload, headers: cookies(token) })
  const list = async () => (await app.inject({ url: `${base}/ai-jobs`, headers: cookies(owner_token) })).json().jobs
  const canvas = (method: 'GET' | 'POST' | 'PATCH', payload?: object, id = '') =>
    app.inject({ method, url: `${base}/objects${id ? `/${id}` : ''}`, payload, headers: { authorization: `Bearer ${editor_token}` } })
  async function create(text: string, x = 0) {
    const reply = await canvas('POST', { x, y: 0, w: 180, h: 100, type: 'sticky', text })
    assert.equal(reply.statusCode, 201)
    return reply.json().id as string
  }
  const request = (ids: string[] = [], kind = 'summary', prompt?: string) => ({ request_id: randomUUID(), kind, selected_ids: ids, prompt })
  const enqueue = async (ids: string[] = [], kind = 'summary', prompt?: string) => {
    const reply = await post('ai-jobs', request(ids, kind, prompt))
    assert.equal(reply.statusCode, 202, reply.body)
    return reply.json().job.id as string
  }
  return { db, address, cookies, board_id, owner_token, editor_token, viewer_token, cleanups, request, enqueue, post, list, canvas, create }
}

test('architecture critique is a private async job and publishes one reviewable thread per finding', async t => {
  const f = await setup(t)
  const gateway = await f.create('Single gateway routes all requests to one database.')
  const jobId = await f.enqueue([gateway], 'critique')
  const job = await claimAiJob(f.db)
  assert.equal(job.id, jobId)
  const result = { findings: [{ object_id: gateway, comment: 'What happens if the gateway becomes unreachable? Define a failover path.' }] }
  await runAiJob(f.db, { summarize: async (_context, _signal, kind) => {
    assert.equal(kind, 'critique')
    return result
  } }, job, new AbortController().signal)
  assert.deepEqual((await f.list())[0].result, result)
  const path = `ai-critiques/${jobId}/publish`
  assert.equal((await f.post(path, undefined, f.viewer_token)).statusCode, 403)
  const published = await f.post(path)
  assert.equal(published.statusCode, 200, published.body)
  assert.deepEqual((await f.post(path)).json(), published.json())
  const threads = await f.db.query<{ object_id: string; body: string }>(`SELECT t.object_id, m.body FROM discussion_threads t
    JOIN discussion_messages m ON m.board_id=t.board_id AND m.thread_id=t.id WHERE t.board_id=$1`, [f.board_id])
  assert.deepEqual(threads.rows, [{ object_id: gateway, body: `AI design critique: ${result.findings[0].comment}` }])
})

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000
  while (!check() && Date.now() < deadline) await delay(10)
  assert.ok(check())
}

test('board and selection briefs insert once, sync, preserve sources and honor stale and undo conflicts', async t => {
  const f = await setup(t)
  const ids: string[] = []
  for (const [i, note] of notes.entries()) ids.push(await f.create(note, i * 1100))
  assert.equal((await f.post('ai-jobs', f.request(ids), f.viewer_token)).statusCode, 403)
  const id = await f.enqueue(ids)
  const signal = new AbortController().signal
  async function generate(scope: 'board' | 'selection') {
    const job = await claimAiJob(f.db)
    assert.ok(job)
    assert.equal(job.context.scope, scope)
    await runAiJob(f.db, { summarize: async context => makeBrief(context) }, job, signal)
  }
  await generate('selection')
  const apply = (id: string, op: string, revision: number, token?: string) => f.post(`ai-briefs/${id}/${op}`, { revision }, token)
  const before = (await f.canvas('GET')).json().objects
  const doc = new Y.Doc()
  let synced = false
  class Socket extends WebSocket {
    constructor(url: string) { super(url, { headers: f.cookies(f.editor_token) }) }
  }
  const client = new HocuspocusProvider({ url: `${f.address.replace('http:', 'ws:')}/api/sync/${f.board_id}`, name: f.board_id,
    document: doc, awareness: null, WebSocketPolyfill: Socket, onSynced: ({ state }) => { synced = state } })
  f.cleanups.push(() => { client.destroy(); doc.destroy() })
  await until(() => synced)
  const frame = `ai-brief-${id}`
  const seq = async () => BigInt((await f.db.query('SELECT next_seq FROM board_documents WHERE board_id=$1', [f.board_id])).rows[0].next_seq)
  const baseline = await seq()
  assert.equal((await apply(id, 'apply', 0, f.editor_token)).statusCode, 404)
  assert.deepEqual((await Promise.all([apply(id, 'apply', 0), apply(id, 'apply', 0)])).map(r => r.statusCode), [200, 200])
  assert.equal(await seq(), baseline + 1n)
  await until(() => objectsOf(doc).has(frame))
  const after = (await f.canvas('GET')).json().objects
  assert.deepEqual(after.filter((item: { id: string }) => ids.includes(item.id)), before)
  const actionText = `Owner: Priya · Deadline: Friday\nSource ${ids[1]}: “${notes[1]}”`
  assert.ok(after.some((item: { text: string }) => item.text.includes(actionText)))
  await until(() => [...objectsOf(doc).values()].some(item => String(item.get('text')).includes(actionText)))
  assert.equal((await apply(id, 'undo', 1)).statusCode, 200)
  await until(() => !objectsOf(doc).has(frame))
  assert.equal((await apply(id, 'redo', 2)).statusCode, 200)
  await until(() => objectsOf(doc).has(frame))
  assert.deepEqual((await f.canvas('GET')).json().objects, after)
  assert.equal((await f.canvas('PATCH', { text: 'Collaborator changed the brief title' }, frame)).statusCode, 204)
  assert.equal((await apply(id, 'undo', 3)).statusCode, 409)

  const boardJob = await f.enqueue()
  await generate('board')
  assert.equal((await f.canvas('PATCH', { text: 'Decision: Revisit the release scope.' }, ids[0])).statusCode, 204)
  const rejected = await apply(boardJob, 'apply', 0)
  assert.equal(rejected.statusCode, 409)
  assert.equal(rejected.json().code, 'stale_sources')
  for (let i = 0; i < 25; i++) await f.create(`Dense group ${i}: ${'😀'.repeat(600)}`)
  const distant = await f.create('An isolated planning note', 8000)
  await f.enqueue()
  const bounded = await claimAiJob(f.db)
  assert.ok(bounded && bounded.context.omitted > 0 && bounded.context.shortened > 0)
  assert.ok(bounded.context.objects.some(item => item.id === distant))
  assert.equal(bounded.context.objects.length, 24)
  assert.ok(bounded.context.objects.reduce((n, item) => n + Buffer.byteLength(JSON.stringify(item.text)) - 2, 0) <= 4500)
})

test('live facilitator end-to-end: clustering, diagram and cited summary', {
  skip: process.env.MIRRO_AI_LIVE_TEST !== '1', timeout: 390_000,
}, async t => {
  for (const kind of ['cluster', 'diagram', 'summary']) await t.test(kind, async sample => {
    const metrics: ProviderMetrics[] = []
    const provider = ollamaProvider(process.env, measured => { metrics.push(measured) })
    assert.ok(provider, 'Configure MIRRO_AI_MODEL and the Ollama endpoint before running live inference')
    const f = await setup(sample)
    const ids = kind === 'diagram' ? [] : await Promise.all(notes.map((note, i) => f.create(note, i * 1100)))
    f.cleanups.push(startAiWorker(f.db, provider, () => {}))
    const start = performance.now()
    const id = await f.enqueue(ids, kind, kind === 'diagram'
      ? 'Draw a URL shortener: API gateway, app servers, Redis cache, PostgreSQL, analytics workers. Connect their data flows.' : undefined)
    const deadline = Date.now() + 96_000
    let job
    do {
      job = (await f.list()).find((item: { id: string }) => item.id === id)
      if (['completed', 'failed'].includes(job?.status)) break
      await delay(250)
    } while (Date.now() < deadline)
    console.log(JSON.stringify({ kind, status: job?.status, error: job?.error_code, attempt: job?.attempt,
      total_ms: Math.round(performance.now() - start), provider: metrics, result: job?.result }))
    assert.equal(job?.status, 'completed')
    const path = kind === 'cluster' ? `ai-jobs/${id}` : `${kind === 'summary' ? 'ai-briefs' : 'ai-diagrams'}/${id}`
    const body = kind === 'cluster' ? undefined : { revision: 0 }
    const inserted = await f.post(`${path}/apply`, body)
    assert.equal(inserted.statusCode, 200, inserted.body)
    const undo = await f.post(`${path}/undo`, kind === 'cluster' ? undefined : { revision: 1 })
    assert.equal(undo.statusCode, 200, undo.body)
  })
})
