import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { startPostgres } from '../experiments/postgres-durability/postgres.ts'
import { createApp } from '../backend/src/app.ts'
import { migrate, openDatabase } from '../backend/src/db.ts'

const port = 4184
const origin = `http://localhost:${port}`
const pg = await startPostgres()
const address = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
address.password = pg.env.MIRRO_PG_PASSWORD
const db = openDatabase(address.href)
process.env.MIRRO_ENABLE_EVAL = '1'
const app = createApp(db, origin)
let web, browser

async function expectStatus(response, status) {
  assert.equal(response.status, status, `${response.status} from ${new URL(response.url).pathname}`)
  return response
}

async function poll(fn, label, timeout = 8000) {
  const start = performance.now()
  for (;;) {
    if (await fn()) return
    assert.ok(performance.now() - start < timeout, label)
    await delay(75)
  }
}

try {
  await migrate(db)
  process.env.MIRRO_API_TARGET = await app.listen({ port: 0, host: '127.0.0.1' })
  web = await preview({ preview: { host: 'localhost', port, strictPort: true } })
  browser = await chromium.launch()
  const errors = []
  async function board() {
    const response = await expectStatus(await fetch(`${origin}/api/eval/session`, { method: 'POST' }), 200)
    return response.json()
  }
  const fixture = await board()
  const api = `/api/boards/${fixture.board_id}`
  const headers = { origin }
  const options = { viewport: { width: 1280, height: 900 } }
  const owner = await browser.newContext(options)
  assert.equal((await owner.request.post(`${origin}/api/eval/browser-session`, {
    headers: { ...headers, authorization: `Bearer ${fixture.owner_token}` },
  })).status(), 204)
  const invitation = await owner.request.post(`${origin}${api}/shares`, { headers, data: { kind: 'link', role: 'editor' } })
  assert.equal(invitation.status(), 201)
  const share = new URLSearchParams(new URL((await invitation.json()).url).hash.slice(1)).get('share')
  const contexts = [owner]
  // Registration is limited to five attempts per minute. Each peer has its own session and CRDT document.
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext(options)
    const data = { email: `browser-${randomUUID()}@example.invalid`, password: randomUUID() }
    assert.equal((await context.request.post(`${origin}/api/auth/register`, { headers, data })).status(), 201)
    assert.equal((await context.request.post(`${origin}/api/auth/login`, { headers, data })).status(), 200)
    assert.equal((await context.request.post(`${origin}/api/shares/redeem`, { headers, data: { token: share } })).status(), 200)
    contexts.push(context)
  }
  const pages = await Promise.all(contexts.map(async context => {
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${origin}/boards/${fixture.board_id}`)
    await page.getByText(/Canvas synced/).waitFor({ timeout: 8000 })
    return page
  }))
  await Promise.all(pages.map(async (page, i) => {
    await page.getByRole('button', { name: 'Sticky note', exact: true }).click()
    await page.locator('.konvajs-content').click({ position: { x: 130 + 28 * i, y: 210 + 110 * i } })
  }))
  const getObjects = async () => {
    const response = await expectStatus(await fetch(`${origin}${api}/objects`, { headers: {
      authorization: `Bearer ${fixture.viewer_token}`,
    } }), 200)
    return (await response.json()).objects
  }
  await poll(async () => (await getObjects()).length === 6, 'all six browser edits must persist')
  assert.equal(new Set((await getObjects()).map(item => item.id)).size, 6)
  // A peer observes the REST edit by double-clicking the synced note, not by reading the REST response.
  const created = await expectStatus(await fetch(`${origin}${api}/objects`, {
    method: 'POST', headers: { authorization: `Bearer ${fixture.owner_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'sticky', x: 560, y: 140, w: 160, h: 120, text: 'Added through the evaluator' }),
  }), 201)
  const { id } = await created.json()
  const editor = pages[1]
  const label = editor.getByRole('textbox', { name: 'Edit sticky note text' })
  await poll(async () => {
    await editor.locator('.konvajs-content').dblclick({ position: { x: 690, y: 250 } })
    return label.isVisible()
  }, 'the browser receives an editable REST-created note')
  assert.equal(await label.inputValue(), 'Added through the evaluator')
  await label.fill('Edited by a browser')
  await label.press('Tab')
  await poll(async () => (await getObjects()).find(item => item.id === id)?.text === 'Edited by a browser', 'edited text is committed')
  await editor.getByRole('button', { name: 'Undo', exact: true }).click()
  await poll(async () => (await getObjects()).find(item => item.id === id)?.text === 'Added through the evaluator', 'editor undo preserves the original REST edit')
  await editor.locator('.konvajs-content').click({ position: { x: 690, y: 250 } })
  await editor.keyboard.press('Control+d')
  await poll(async () => (await getObjects()).filter(item => item.text === 'Added through the evaluator').length === 2,
    'duplicating a selected note adds one synced copy')
  for (const context of contexts) await context.close()

  const large = await board()
  const largeApi = `${origin}/api/boards/${large.board_id}/objects`
  let index = 0
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (index < 2000) {
      const n = index++
      await expectStatus(await fetch(largeApi, {
        method: 'POST', headers: { authorization: `Bearer ${large.editor_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ type: ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'][n % 6],
          x: n % 50 * 230, y: Math.floor(n / 50) * 180, w: 180, h: 120, text: `Object ${n} with representative editable text` }),
      }), 201)
    }
  }))
  const loadMs = []
  let pan
  for (let i = 0; i < 3; i++) {
    const context = await browser.newContext(options)
    if (i > 0) assert.equal((await context.request.post(`${origin}/api/eval/browser-session`, {
      headers: { ...headers, authorization: `Bearer ${large.viewer_token}` },
    })).status(), 204)
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const start = performance.now()
    // The first load also covers the token link an evaluator can open in a fresh browser.
    await page.goto(i === 0 ? `${origin}/b/${large.board_id}?token=${large.viewer_token}` : `${origin}/shared/${large.board_id}`,
      { waitUntil: 'domcontentloaded' })
    await page.getByText(/Canvas synced/).waitFor({ timeout: 8000 })
    assert.equal(new URL(page.url()).pathname, `/shared/${large.board_id}`)
    assert.equal(new URL(page.url()).search, '')
    if (i === 0) await page.getByText(/· viewer/).waitFor()
    await page.locator('.konvajs-content canvas').first().waitFor()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    loadMs.push(Math.round(performance.now() - start))
    if (i === 2) {
      await page.getByRole('button', { name: 'Pan canvas', exact: true }).click()
      const canvas = page.locator('.konvajs-content')
      const grid = page.getByRole('region', { name: 'Mirro whiteboard canvas' })
      const background = () => grid.evaluate(el => getComputedStyle(el).backgroundPosition)
      const before = await background()
      const rect = await canvas.boundingBox()
      assert.ok(rect)
      const y = rect.y + 320
      await page.mouse.move(rect.x + 650, y)
      await page.mouse.down()
      const nextFrame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
      const samples = []
      let last = await nextFrame()
      for (let step = 1; step <= 60; step++) {
        await page.mouse.move(rect.x + 650 - step * 7, y)
        const now = await nextFrame()
        samples.push(now - last)
        last = now
      }
      await page.mouse.up()
      await poll(async () => await background() !== before, 'panning moves the board')
      const sorted = samples.toSorted((a, b) => a - b)
      pan = { medianMs: Math.round(sorted[Math.floor(sorted.length / 2)]), worstMs: Math.round(sorted.at(-1)) }
    }
    await context.close()
  }
  console.log(JSON.stringify({ editingBrowsers: pages.length, objects: 2000, loadMs, worstLoadMs: Math.max(...loadMs), pan }))
  assert.ok(Math.max(...loadMs) < 2000, 'each browser load with 2,000 objects must be under two seconds')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  if (web) await new Promise(resolve => web.httpServer.close(resolve))
  await app.close()
  await db.end()
  await pg.stop()
}
