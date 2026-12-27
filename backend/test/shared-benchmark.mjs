import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { sessionCookie } from '../src/auth/sessions.ts'
import { migrate, openDatabase } from '../src/db.ts'

const count = 2000
const origin = 'https://benchmark.mirro.test'
const pg = await startPostgres()
const address = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
address.password = pg.env.MIRRO_PG_PASSWORD
const db = openDatabase(address.href)
const apps = new Set()
process.env.MIRRO_ENABLE_EVAL = '1'
const start = async () => {
  const app = createApp(db, origin)
  apps.add(app)
  return { app, url: await app.listen({ host: '127.0.0.1', port: 0 }) }
}
try {
  await migrate(db)
  const { app: writer, url } = await start()
  const session = await fetch(`${url}/api/eval/session`, { method: 'POST' })
  assert.equal(session.status, 200)
  const { board_id, editor_token, viewer_token } = await session.json()
  const board = `/api/boards/${board_id}/objects`
  const write = { authorization: `Bearer ${editor_token}`, 'content-type': 'application/json' }
  let i = 0
  const seedStart = performance.now()
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (;;) {
      const n = i++
      if (n >= count) return
      const type = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'][n % 6]
      const payload = { type, x: n % 50 * 225, y: Math.floor(n / 50) * 180, w: 185, h: 145,
        text: `Board benchmark ${n} with representative editable text` }
      const response = await fetch(`${url}${board}`, { method: 'POST', headers: write, body: JSON.stringify(payload) })
      assert.equal(response.status, 201, await response.text())
    }
  }))
  const seedMs = Math.round(performance.now() - seedStart)
  await writer.close()
  apps.delete(writer)
  const readMs = [], syncMs = []
  for (let n = 0; n < 5; n++) {
    const { app, url } = await start()
    const timing = performance.now()
    const response = await fetch(`${url}${board}`, { headers: { authorization: `Bearer ${viewer_token}` } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).objects.length, count)
    readMs.push(Math.round(performance.now() - timing))
    const doc = new Y.Doc()
    const map = doc.getMap('objects')
    const begin = performance.now()
    class Socket extends WebSocket {
      constructor(url) { super(url, { origin, headers: { cookie: `${sessionCookie}=${viewer_token}` } }) }
    }
    const provider = new HocuspocusProvider({ url: `${url.replace('http:', 'ws:')}/api/sync/${board_id}`,
      name: board_id, document: doc, awareness: null, WebSocketPolyfill: Socket, maxAttempts: 1 })
    try {
      while (!provider.synced || map.size !== count) {
        assert.ok(performance.now() - begin < 5000, 'timed out syncing the full board')
        await delay(5)
      }
      syncMs.push(Math.round(performance.now() - begin))
    } finally { provider.destroy(); doc.destroy() }
    await app.close()
    apps.delete(app)
  }
  console.log(JSON.stringify({ objects: count, seedMs, readMs, syncMs, worstReadMs: Math.max(...readMs), worstSyncMs: Math.max(...syncMs) }))
  assert.ok(Math.max(...readMs, ...syncMs) < 2000, 'every cold server read and first WebSocket sync must be under 2 seconds')
} finally {
  for (const app of apps) await app.close()
  await db.end()
  await pg.stop()
}
