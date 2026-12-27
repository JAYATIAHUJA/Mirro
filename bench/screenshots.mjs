// Captures README screenshots from a disposable stack with the demo seed.
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { startPostgres } from '../experiments/postgres-durability/postgres.ts'
import { createApp } from '../backend/src/app.ts'
import { migrate, openDatabase } from '../backend/src/db.ts'
import { demoEmail, seedDemo } from '../backend/src/demo-seed.ts'
import { rulesProvider } from '../backend/src/ai/rules.ts'
import { startAiWorker } from '../backend/src/ai/worker.ts'

const port = 4185
const origin = `http://localhost:${port}`
const out = new URL('../docs/screenshots/', import.meta.url)
const shot = name => ({ path: fileURLToPath(new URL(`${name}.png`, out)) })
const password = 'mirro-demo-2026'
const pg = await startPostgres()
const address = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
address.password = pg.env.MIRRO_PG_PASSWORD
const db = openDatabase(address.href)
const app = createApp(db, origin, {}, 'rules')
let web, browser, stopWorker
try {
  await mkdir(out, { recursive: true })
  await migrate(db)
  const { boards: [retro, design] } = await seedDemo(db, password)
  stopWorker = startAiWorker(db, rulesProvider(), () => console.error('worker failed'))
  process.env.MIRRO_API_TARGET = await app.listen({ port: 0, host: '127.0.0.1' })
  web = await preview({ preview: { host: 'localhost', port, strictPort: true } })
  browser = await chromium.launch()
  async function open(role, board) {
    const context = await browser.newContext({ viewport: { width: 1680, height: 900 }, deviceScaleFactor: 1 })
    const login = await context.request.post(`${origin}/api/auth/login`, { headers: { origin }, data: { email: demoEmail(role), password } })
    if (login.status() !== 200) throw new Error(`login ${role}: ${login.status()}`)
    const page = await context.newPage()
    await page.goto(`${origin}/shared/${board.id}`)
    await page.getByText(/Canvas synced/).waitFor({ timeout: 10000 })
    const canvas = page.getByRole('region', { name: 'Mirro whiteboard canvas' })
    await canvas.focus()
    await page.keyboard.press('Shift+Digit1')
    await canvas.evaluate(element => element.blur())
    await page.waitForTimeout(400)
    return page
  }
  const owner = await open('owner', retro)
  const editor = await open('editor', retro)
  const canvas = owner.locator('.konvajs-content')
  const box = await canvas.boundingBox()
  await editor.mouse.move(box.x + 520, box.y + 330)
  await editor.waitForTimeout(150)
  await editor.mouse.move(box.x + 540, box.y + 340)
  await owner.waitForTimeout(800)
  await owner.screenshot(shot('retro-owner'))
  await owner.getByRole('button', { name: 'History' }).click()
  await owner.getByRole('button', { name: /save/i }).first().waitFor({ timeout: 5000 }).catch(() => {})
  await owner.waitForTimeout(400)
  await owner.screenshot(shot('history'))
  await owner.getByRole('button', { name: 'AI facilitator' }).click()
  await owner.getByRole('button', { name: 'Summarize board' }).click()
  await owner.getByText(/Action items/).last().waitFor({ timeout: 15000 })
  await owner.mouse.move(10, 600)
  await owner.waitForTimeout(600)
  await owner.screenshot(shot('ai-facilitator'))
  const designer = await open('editor', design)
  await designer.screenshot(shot('system-design'))
  const viewer = await open('viewer', retro)
  await viewer.screenshot(shot('viewer'))
  console.log('saved', ['retro-owner', 'history', 'ai-facilitator', 'system-design', 'viewer'].join(', '))
} finally {
  await stopWorker?.()
  await browser?.close()
  if (web) await new Promise(resolve => web.httpServer.close(resolve))
  await app.close()
  await db.end()
  await pg.stop()
}
