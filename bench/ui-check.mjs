// Drives the shared-board UI in Chromium: navigation, styling, paste, templates, shapes, shortcuts.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { startPostgres } from '../experiments/postgres-durability/postgres.ts'
import { createApp } from '../backend/src/app.ts'
import { migrate, openDatabase } from '../backend/src/db.ts'
import { demoEmail, seedDemo } from '../backend/src/demo-seed.ts'

const port = 4186
const origin = `http://localhost:${port}`
const out = new URL('../test-results/ui-check/', import.meta.url)
const shot = name => ({ path: fileURLToPath(new URL(`${name}.png`, out)) })
const password = 'mirro-demo-2026'
const pg = await startPostgres()
const address = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
address.password = pg.env.MIRRO_PG_PASSWORD
const db = openDatabase(address.href)
process.env.MIRRO_ENABLE_EVAL = '1'
const app = createApp(db, origin, {}, 'rules')
let web, browser
const errors = []
const results = []
const step = async (name, fn) => { await fn(); results.push(name); console.log('ok', name) }
try {
  await mkdir(out, { recursive: true })
  await migrate(db)
  const { boards: [retro] } = await seedDemo(db, password)
  process.env.MIRRO_API_TARGET = await app.listen({ port: 0, host: '127.0.0.1' })
  web = await preview({ preview: { host: 'localhost', port, strictPort: true } })
  browser = await chromium.launch()
  const options = { viewport: { width: 1440, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] }
  const context = await browser.newContext(options)
  // A blank evaluator board exercises the empty state and templates.
  const fixture = await (await fetch(`${origin}/api/eval/session`, { method: 'POST' })).json()
  assert.equal((await context.request.post(`${origin}/api/eval/browser-session`, {
    headers: { origin, authorization: `Bearer ${fixture.owner_token}` },
  })).status(), 204)
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const blank = { id: fixture.board_id, token: fixture.owner_token }
  await page.goto(`${origin}/shared/${blank.id}`)
  await page.getByText(/Canvas synced/).waitFor({ timeout: 10000 })
  const canvas = page.locator('.konvajs-content')
  const region = page.getByRole('region', { name: 'Mirro whiteboard canvas' })
  const zoom = async () => Number((await page.getByRole('button', { name: /^Zoom options/ }).getAttribute('aria-label')).match(/(\d+)%/)[1])
  const objects = async () => (await (await fetch(`${origin}/api/boards/${blank.id}/objects`, {
    headers: { authorization: `Bearer ${blank.token}` },
  })).json()).objects
  const poll = async (check, message) => {
    for (let i = 0; i < 60; i++) { if (await check()) return; await page.waitForTimeout(100) }
    throw new Error(message)
  }

  await step('empty state offers templates', async () => {
    await page.getByRole('region', { name: 'Getting started' }).waitFor()
    await page.screenshot(shot('01-empty'))
  })
  await step('template gallery filters by category and search', async () => {
    await page.getByRole('button', { name: 'Templates', exact: true }).click()
    await page.getByRole('button', { name: 'Strategy', exact: true }).click()
    assert.equal(await page.locator('.template-card').count(), 2)
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await page.getByPlaceholder('Search templates').fill('kanban')
    assert.equal(await page.locator('.template-card').count(), 1)
    await page.getByPlaceholder('Search templates').fill('')
    await page.screenshot(shot('02-templates'))
    await page.getByRole('button', { name: 'Insert Kanban board template' }).click()
    await poll(async () => (await objects()).length === 8, 'kanban template inserts 8 objects')
  })
  await step('paste a list makes one sticky per line at the cursor', async () => {
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + 300, box.y + 650)
    await region.focus()
    await page.evaluate(() => {
      const data = new DataTransfer()
      data.setData('text/plain', '- Faster onboarding\n- Dark mode\n- Offline sync\n- Export to Notion')
      document.querySelector('.konvajs-content canvas').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
    })
    await poll(async () => (await objects()).filter(item => item.type === 'sticky').length === 8, 'four pasted stickies')
    await page.getByText('Pasted 4 sticky notes, one per line').waitFor()
    await page.screenshot(shot('03-paste-list'))
  })
  await step('mouse wheel zooms, trackpad scroll pans, keyboard zooms and fits', async () => {
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + 500, box.y + 400)
    const before = await zoom()
    await page.mouse.wheel(0, -100)
    await poll(async () => await zoom() > before, 'wheel notch zooms in')
    const z = await zoom()
    const position = () => region.evaluate(el => getComputedStyle(el).backgroundPosition)
    const pos = await position()
    await page.mouse.wheel(6, 14)
    await poll(async () => await position() !== pos, 'trackpad scroll pans')
    assert.equal(await zoom(), z, 'trackpad scroll does not zoom')
    await region.focus()
    await page.keyboard.press('Control+0')
    await poll(async () => await zoom() === 100, 'Ctrl+0 resets zoom')
    await page.keyboard.press('Control+Equal')
    await poll(async () => await zoom() === 125, 'Ctrl+= steps to 125%')
    await page.keyboard.press('Shift+Digit1')
    await page.waitForTimeout(200)
    assert.notEqual(await zoom(), 125, 'Shift+1 fits all objects')
  })
  await step('selection toolbar styles many objects at once', async () => {
    await region.focus()
    await page.keyboard.press('Control+a')
    const toolbar = page.getByRole('region', { name: 'Selection formatting' })
    await toolbar.waitFor()
    await toolbar.getByText(/\d+ selected/).waitFor()
    await toolbar.getByRole('button', { name: 'Fill color' }).click()
    await page.getByRole('button', { name: 'Fill: Mint' }).click()
    await poll(async () => (await objects()).filter(item => item.type !== 'connector').every(item => item.fill === '#b9e4cf'), 'bulk fill applies')
    await toolbar.getByRole('button', { name: 'Increase text size' }).click()
    await poll(async () => (await objects()).every(item => item.fontSize === 16), 'text size steps up for every object')
    await page.screenshot(shot('04-bulk-style'))
    await page.getByRole('button', { name: 'Undo' }).click()
    await poll(async () => (await objects()).every(item => item.fontSize === 15), 'one undo reverts the whole bulk change')
  })
  await step('copy and paste through the system clipboard lands at the cursor', async () => {
    await region.focus()
    await page.keyboard.press('Escape')
    const box = await canvas.boundingBox()
    const before = (await objects()).length
    await page.keyboard.press('Shift+Digit1')
    await page.waitForTimeout(200)
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+c')
    const text = await page.evaluate(() => navigator.clipboard.readText())
    assert.match(text, /Faster onboarding/)
    await page.mouse.move(box.x + box.width - 260, box.y + 160)
    await page.keyboard.press('Control+v')
    await poll(async () => (await objects()).length === before * 2, 'paste duplicates every copied object')
  })
  await step('new sticky notes reuse the last sticky colour', async () => {
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+0')
    await region.focus()
    await page.keyboard.press('n')
    const box = await canvas.boundingBox()
    await page.mouse.click(box.x + 700, box.y + 300)
    await poll(async () => (await objects()).filter(item => item.fill === '#b9e4cf').length > 0, 'sticky with remembered colour')
  })
  await step('text corner resize scales the font', async () => {
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+0')
    await region.focus()
    await page.keyboard.press('t')
    const box = await canvas.boundingBox()
    await page.mouse.click(box.x + 200, box.y + 120)
    await page.keyboard.type('Heading')
    await page.keyboard.press('Escape')
    await poll(async () => (await objects()).some(item => item.type === 'text' && item.text === 'Heading'),
      `typing replaces the placeholder: ${JSON.stringify((await objects()).filter(item => item.type === 'text').map(item => item.text))}`)
    const id = (await objects()).find(item => item.type === 'text').id
    await page.mouse.click(box.x + 260, box.y + 120)
    // Bottom-right transformer anchor of a 240×64 text box centred vertically on the click point.
    await page.mouse.move(box.x + 440, box.y + 152)
    await page.mouse.down()
    await page.mouse.move(box.x + 560, box.y + 184, { steps: 8 })
    await page.mouse.up()
    await poll(async () => (await objects()).find(item => item.id === id).fontSize > 20, 'font grows with the box')
    await page.screenshot(shot('05-text-resize'))
  })
  await step('drag draws a chosen shape at any size, ready for a label', async () => {
    // A fresh board keeps quick-connect placement free of earlier objects.
    const fresh = await (await fetch(`${origin}/api/eval/session`, { method: 'POST' })).json()
    assert.equal((await context.request.post(`${origin}/api/eval/browser-session`, {
      headers: { origin, authorization: `Bearer ${fresh.owner_token}` },
    })).status(), 204)
    Object.assign(blank, { id: fresh.board_id, token: fresh.owner_token })
    await page.goto(`${origin}/shared/${blank.id}`)
    await page.getByText(/Canvas synced/).waitFor({ timeout: 10000 })
    await region.focus()
    await page.keyboard.press('Control+0')
    await page.getByRole('button', { name: /^Shapes,/ }).click()
    await page.getByRole('group', { name: 'Shape library' }).waitFor()
    await page.screenshot(shot('06-shape-picker'))
    await page.getByRole('button', { name: 'Diamond', exact: true }).click()
    const box = await canvas.boundingBox()
    await page.mouse.click(box.x + 300, box.y + 300)
    await page.getByRole('status').filter({ hasText: 'Drag to draw the shape' }).waitFor()
    await page.screenshot(shot('06-click-hint'))
    assert.equal((await objects()).length, 0, 'a click with a shape tool creates nothing')
    await page.mouse.move(box.x + 420, box.y + 420)
    await page.mouse.down()
    await page.mouse.move(box.x + 660, box.y + 580, { steps: 10 })
    await page.screenshot(shot('06-draw-preview-drag'))
    await page.mouse.up()
    await page.keyboard.type('Ship it?')
    await page.keyboard.press('Escape')
    await poll(async () => (await objects()).some(item => item.shape === 'diamond' && item.text === 'Ship it?' && item.w === 240 && item.h === 160),
      `diamond drawn at 240×160: ${JSON.stringify((await objects()).filter(item => item.type === 'rect').map(({ shape, w, h, text }) => ({ shape, w, h, text })))}`)
  })
  await step('quick-connect handle adds a linked copy and snapping lines it up', async () => {
    const box = await canvas.boundingBox()
    const diamond = (await objects()).find(item => item.shape === 'diamond')
    await page.mouse.click(box.x + 540, box.y + 500)
    // The right-hand "+" sits 22 px past the right edge at mid-height.
    await page.mouse.click(box.x + 420 + 240 + 22, box.y + 500)
    await page.keyboard.type('Launch')
    await page.keyboard.press('Escape')
    await poll(async () => (await objects()).some(item => item.text === 'Launch'), 'connected copy accepts a label')
    const all = await objects()
    const copy = all.find(item => item.text === 'Launch')
    assert.equal(copy.shape, 'diamond')
    assert.equal(copy.x, diamond.x + 240 + 72)
    assert.equal(copy.y, diamond.y)
    assert.ok(all.some(item => item.type === 'connector' && item.start.targetId === diamond.id && item.end.targetId === copy.id), 'arrow joins the pair')
    // Drag the copy below the diamond, 4 px off its left edge; it should snap flush.
    const startX = box.x + 420 + 312 + 120, startY = box.y + 500
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX - 312 + 4, startY + 230, { steps: 12 })
    await page.screenshot(shot('07-snap-guides'))
    await page.mouse.up()
    await poll(async () => (await objects()).find(item => item.id === copy.id).x === diamond.x, 'copy snaps to the diamond left edge')
  })
  await step('selection toolbar converts the shape, dashes the border and sets an exact size', async () => {
    const id = (await objects()).find(item => item.text === 'Launch').id
    const toolbar = page.getByRole('region', { name: 'Object formatting' })
    await toolbar.getByRole('button', { name: 'Shape, Diamond' }).click()
    await page.getByRole('group', { name: 'Change shape' }).getByRole('button', { name: 'Cylinder' }).click()
    await toolbar.getByRole('button', { name: 'Border style' }).click()
    await page.getByRole('group', { name: 'Border pattern' }).getByRole('button', { name: 'Dashed' }).click()
    await toolbar.getByRole('button', { name: /^Size, / }).click()
    const width = page.getByLabel('W', { exact: true })
    await width.fill('300')
    await width.press('Enter')
    await poll(async () => {
      const item = (await objects()).find(object => object.id === id)
      return item.shape === 'cylinder' && item.strokeStyle === 'dashed' && item.w === 300
    }, `shape, border pattern and width apply: ${JSON.stringify((await objects()).find(object => object.id === id))}`)
    await page.screenshot(shot('08-shape-format'))
    await page.keyboard.press('Escape')
  })
  await step('arrange aligns a multi-selection', async () => {
    const box = await canvas.boundingBox()
    await region.focus()
    await page.keyboard.press('Escape')
    await page.mouse.click(box.x + 540, box.y + 500)
    await page.keyboard.down('Shift')
    await page.mouse.click(box.x + 560, box.y + 730)
    await page.keyboard.up('Shift')
    const toolbar = page.getByRole('region', { name: 'Selection formatting' })
    await toolbar.getByText('2 selected').waitFor()
    await toolbar.getByRole('button', { name: 'Arrange' }).click()
    await page.getByRole('button', { name: 'Align right' }).click()
    await poll(async () => {
      const [a, b] = (await objects()).filter(item => item.type === 'rect')
      return a && b && a.x + a.w === b.x + b.w
    }, 'right edges line up')
    await page.keyboard.press('Escape')
  })
  await step('help panel and minimap', async () => {
    await page.keyboard.press('Escape')
    await region.focus()
    await page.keyboard.press('Shift+Digit1')
    await page.keyboard.press('?')
    await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
    await page.getByRole('img', { name: /minimap/i }).waitFor()
    await page.screenshot(shot('09-help-minimap'))
    await page.keyboard.press('Escape')
    await region.focus()
    await page.keyboard.press('m')
    await poll(async () => !(await page.getByRole('img', { name: /minimap/i }).count()), 'M hides minimap')
  })
  await step('side panel collapses for a full-width canvas', async () => {
    await page.getByRole('button', { name: 'Hide side panel' }).click()
    assert.equal(await page.locator('.discussion-panel').count(), 0)
    await page.screenshot(shot('10-panel-closed'))
    await page.getByRole('button', { name: 'Show side panel' }).click()
  })
  await step('seeded retro board renders for its owner', async () => {
    const demo = await browser.newContext(options)
    assert.equal((await demo.request.post(`${origin}/api/auth/login`, { headers: { origin }, data: { email: demoEmail('owner'), password } })).status(), 200)
    const owner = await demo.newPage()
    owner.on('pageerror', error => errors.push(error.message))
    await owner.goto(`${origin}/shared/${retro.id}`)
    await owner.getByText(/Canvas synced/).waitFor({ timeout: 10000 })
    await owner.getByRole('region', { name: 'Mirro whiteboard canvas' }).focus()
    await owner.keyboard.press('Shift+Digit1')
    await owner.waitForTimeout(300)
    await owner.screenshot(shot('11-retro'))
    await demo.close()
  })
  for (const size of [{ width: 1024, height: 720 }, { width: 420, height: 820 }]) {
    await step(`layout at ${size.width}px`, async () => {
      await page.setViewportSize(size)
      await page.waitForTimeout(300)
      const panelToggle = await page.getByRole('button', { name: /side panel$/ }).boundingBox()
      assert.ok(panelToggle && panelToggle.x + panelToggle.width <= size.width, 'header controls stay on screen')
      await page.screenshot(shot(`12-width-${size.width}`))
    })
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: results.length, errors }))
} finally {
  await browser?.close()
  if (web) await new Promise(resolve => web.httpServer.close(resolve))
  await app.close()
  await db.end()
  await pg.stop()
}
