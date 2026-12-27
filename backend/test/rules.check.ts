import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { validateClusters, type Context } from '../src/ai/contracts.ts'
import { validateBrief } from '../src/ai/brief-contract.ts'
import { validateDiagram } from '../src/ai/diagram-contract.ts'
import { validateCritique } from '../src/ai/critique.ts'
import { configuredProvider } from '../src/ai/provider.ts'
import { briefBoard, clusterNotes, critiqueDesign, rulesProvider, textToDiagram } from '../src/ai/rules.ts'
import { claimAiJob, runAiJob } from '../src/ai/worker.ts'
import { sessionCookie } from '../src/auth/sessions.ts'
import { migrate, openDatabase } from '../src/db.ts'

const origin = 'https://mirro.test'
const context = (objects: { id: string; type: string; text: string }[]): Context =>
  ({ scope: 'board', objects, omitted: 0, shortened: 0, brief_sources: Object.fromEntries(objects.map(item => [item.id, 'v'])) })

test('the rules engine is the default only when no model is configured', () => {
  assert.equal(configuredProvider({})?.engine, 'rules')
  assert.equal(configuredProvider({ MIRRO_AI_MODEL: 'rules' })?.engine, 'rules')
  assert.equal(configuredProvider({ MIRRO_AI_RULES: 'off' }), undefined)
  assert.equal(configuredProvider({ MIRRO_AI_MODEL: 'qwen2.5:7b' })?.engine, 'model')
  assert.throws(() => configuredProvider({ MIRRO_AI_MODEL: 'llama3' }))
})

test('rule-based clustering groups notes by shared words and passes the cluster contract', () => {
  const notes = [
    { id: 'a', text: 'Flaky end-to-end tests blocked merges' }, { id: 'b', text: 'Test suite is slow and flaky' },
    { id: 'c', text: 'Missed flaky checkout tests before shipping' }, { id: 'd', text: 'Design reviews happen too late' },
    { id: 'e', text: 'Late design reviews caused rework' }, { id: 'f', text: 'Release shipped two days early' },
  ]
  const result = validateClusters(clusterNotes(notes), notes.map(note => note.id))
  assert.ok(result)
  const themeOf = (id: string) => result.themes.find(theme => theme.note_ids.includes(id))!
  assert.deepEqual(themeOf('a').note_ids, ['a', 'b', 'c'])
  assert.match(themeOf('a').label, /flaky/i)
  assert.deepEqual(themeOf('d').note_ids, ['d', 'e'])
  assert.equal(themeOf('f').label, 'Other ideas')
  const unrelated = [{ id: 'x', text: 'Alpha' }, { id: 'y', text: 'Beta' }]
  assert.deepEqual(validateClusters(clusterNotes(unrelated), ['x', 'y'])?.themes, [{ label: 'Ideas', note_ids: ['x', 'y'] }])
})

test('rule-based diagrams parse arrows, relationships and step lists', () => {
  const chain = validateDiagram(textToDiagram('Users -> Load balancer -> API servers -> Postgres'))
  assert.ok(chain)
  assert.deepEqual(chain.nodes.map(node => node.label), ['Users', 'Load balancer', 'API servers', 'Postgres'])
  assert.equal(chain.edges.length, 3)
  assert.equal(chain.nodes.find(node => node.label === 'Postgres')?.shape, 'ellipse')
  assert.equal(chain.nodes.find(node => node.label === 'Users')?.shape, 'sticky')

  const prose = validateDiagram(textToDiagram('The web app calls the checkout API. The checkout API writes to Postgres and Redis. A worker reads from the queue.'))
  assert.ok(prose)
  const id = (label: string) => prose.nodes.find(node => node.label === label)?.id
  assert.ok(prose.edges.some(edge => edge.from === id('Web app') && edge.to === id('Checkout API') && edge.label === 'calls'))
  assert.ok(prose.edges.some(edge => edge.from === id('Checkout API') && edge.to === id('Redis') && edge.label === 'writes'))
  assert.ok(prose.edges.some(edge => edge.from === id('Worker') && edge.to === id('Queue')))

  const steps = validateDiagram(textToDiagram('User signs up, verifies email, then completes onboarding'))
  assert.ok(steps)
  assert.deepEqual(steps.nodes.map(node => node.label), ['User signs up', 'Verifies email', 'Completes onboarding'])
  assert.equal(steps.edges.length, 2)
  assert.ok(validateDiagram(textToDiagram('<script>?!')))
})

test('rule-based critique comments on distinct design objects', () => {
  const design = context([
    { id: 'client', type: 'rect', text: 'Web client' }, { id: 'api', type: 'rect', text: 'Checkout API' },
    { id: 'db', type: 'rect', text: 'Orders database' }, { id: 'pay', type: 'rect', text: 'Payment provider' },
    { id: 'link', type: 'connector', text: 'SQL' },
  ])
  const result = validateCritique(critiqueDesign(design), design)
  assert.ok(result)
  const byObject = new Map(result.findings.map(item => [item.object_id, item.comment]))
  assert.deepEqual([...byObject.keys()].sort(), ['api', 'client', 'db', 'pay'])
  assert.match(byObject.get('db')!, /^Rule-based check: .*single point of failure/)
  assert.match(byObject.get('pay')!, /idempotency/)
  assert.match(byObject.get('api')!, /monitoring/)
})

test('rule-based briefs quote decisions, owned actions and questions verbatim', () => {
  const board = context([
    { id: 'n1', type: 'sticky', text: 'Flaky end-to-end tests blocked merges' },
    { id: 'n2', type: 'sticky', text: 'Test suite is slow and flaky' },
    { id: 'n3', type: 'sticky', text: 'Action: Quarantine flaky tests; Owner: Priya Shah; Deadline: Friday' },
    { id: 'n4', type: 'sticky', text: 'Decision: Move CI to larger runners.' },
    { id: 'n5', type: 'sticky', text: 'Why do design reviews happen so late?' },
    { id: 'f', type: 'frame', text: 'To improve' },
  ])
  const raw = briefBoard(board)
  const brief = validateBrief(raw, board)
  assert.ok(brief)
  assert.deepEqual(brief.action_items.map(({ text, owner, deadline }) => ({ text, owner, deadline })),
    [{ text: 'Quarantine flaky tests', owner: 'Priya Shah', deadline: 'Friday' }])
  assert.deepEqual(brief.decisions.map(row => row.text), ['Move CI to larger runners.'])
  assert.deepEqual(brief.open_questions.map(row => row.text), ['Why do design reviews happen so late?'])
  assert.ok(brief.themes.some(row => /flaky/i.test(row.text)))
  assert.ok(brief.executive_summary.length >= 2)
})

test('rules engine jobs run through the worker and apply to the canvas', { timeout: 90_000 }, async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  process.env.MIRRO_ENABLE_EVAL = '1'
  const app = createApp(db, origin, {}, 'rules')
  t.after(async () => {
    try { await app.close(); await db.end() } finally { await pg.stop() }
  })
  await migrate(db)
  const session = (await app.inject({ method: 'POST', url: '/api/eval/session' })).json()
  const base = `/api/boards/${session.board_id}`
  const bearer = { authorization: `Bearer ${session.editor_token}` }
  const browser = { origin, cookie: `${sessionCookie}=${session.editor_token}` }
  const ids: string[] = []
  for (const text of ['Flaky tests blocked merges', 'Slow flaky test suite', 'Design reviews too late', 'Late design feedback']) {
    const created = await app.inject({ method: 'POST', url: `${base}/objects`, headers: bearer, payload: { type: 'sticky', x: ids.length * 200, y: 0, w: 160, h: 110, text } })
    assert.equal(created.statusCode, 201)
    ids.push(created.json().id)
  }
  const listing = await app.inject({ method: 'GET', url: `${base}/ai-jobs`, headers: browser })
  assert.equal(listing.json().engine, 'rules')
  async function run(payload: object) {
    const submitted = await app.inject({ method: 'POST', url: `${base}/ai-jobs`, headers: browser, payload: { request_id: randomUUID(), ...payload } })
    assert.equal(submitted.statusCode, 202)
    const job = await claimAiJob(db)
    assert.ok(job)
    await runAiJob(db, rulesProvider(), job, new AbortController().signal)
    const done = (await app.inject({ method: 'GET', url: `${base}/ai-jobs`, headers: browser })).json().jobs.find((item: { id: string }) => item.id === job.id)
    assert.equal(done.status, 'completed', done.error_code)
    return done
  }
  const cluster = await run({ kind: 'cluster', selected_ids: ids })
  assert.equal(cluster.result.themes.length, 2)
  const applied = await app.inject({ method: 'POST', url: `${base}/ai-jobs/${cluster.id}/apply`, headers: browser })
  assert.equal(applied.statusCode, 200)
  const objects = (await app.inject({ method: 'GET', url: `${base}/objects`, headers: bearer })).json().objects
  assert.ok(objects.length > ids.length, 'applying the clusters adds theme frames to the shared canvas')
  const summary = await run({ kind: 'summary', selected_ids: [] })
  assert.ok(summary.result.executive_summary.length >= 1)
  const diagram = await run({ kind: 'diagram', selected_ids: [], prompt: 'Browser -> API -> Postgres' })
  assert.equal(diagram.result.nodes.length, 3)
  const critique = await run({ kind: 'critique', selected_ids: [] })
  assert.ok(Array.isArray(critique.result.findings))
})
