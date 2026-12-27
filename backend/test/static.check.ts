import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliDecompressSync } from 'node:zlib'
import { startPostgres } from '../../experiments/postgres-durability/postgres.ts'
import { createApp } from '../src/app.ts'
import { migrate, openDatabase } from '../src/db.ts'
import { loadSite, serveSite } from '../src/static.ts'

test('one process serves the web app, the API and a health check', async t => {
  const pg = await startPostgres()
  const url = new URL(`postgres://mirro_test@127.0.0.1:${pg.env.MIRRO_PG_PORT}/postgres`)
  url.password = pg.env.MIRRO_PG_PASSWORD
  const db = openDatabase(url.href)
  const dir = await mkdtemp(join(tmpdir(), 'mirro-site-'))
  t.after(async () => {
    try { await db.end() } finally { await pg.stop(); await rm(dir, { recursive: true, force: true }) }
  })
  await migrate(db)
  const html = `<!doctype html><title>Mirro</title>${'<!-- padding -->'.repeat(100)}`
  await mkdir(join(dir, 'assets'))
  await writeFile(join(dir, 'index.html'), html)
  await writeFile(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)')
  await writeFile(join(dir, 'favicon.svg'), '<svg/>')

  process.env.MIRRO_ENABLE_EVAL = '0'
  const app = createApp(db, 'https://mirro.test')
  serveSite(app, await loadSite(dir))
  t.after(() => app.close())

  const health = await app.inject({ url: '/api/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { ok: true })

  const asset = await app.inject({ url: '/assets/app-abc123.js' })
  assert.equal(asset.statusCode, 200)
  assert.match(String(asset.headers['content-type']), /^text\/javascript/)
  assert.match(String(asset.headers['cache-control']), /immutable/)
  assert.equal(asset.body, 'console.log(1)')

  for (const route of ['/', '/shared/abc', '/boards/xyz?x=1', '/b/abc']) {
    const page = await app.inject({ url: route })
    assert.equal(page.statusCode, 200, route)
    assert.equal(page.headers['cache-control'], 'no-cache')
    assert.equal(page.body, html)
  }
  const compressed = await app.inject({ url: '/shared/abc', headers: { 'accept-encoding': 'gzip, br' } })
  assert.equal(compressed.headers['content-encoding'], 'br')
  assert.equal(brotliDecompressSync(compressed.rawPayload).toString(), html)

  assert.equal((await app.inject({ url: '/missing.png' })).statusCode, 404)
  assert.equal((await app.inject({ url: '/assets/../index.html' })).statusCode, 200)
  // Only files loaded from the build are ever sent, so traversal falls back to the app shell.
  assert.equal((await app.inject({ url: '/%2e%2e/%2e%2e/etc/passwd' })).body, html)
  const api = await app.inject({ url: '/api/nope' })
  assert.equal(api.statusCode, 404)
  assert.deepEqual(api.json(), { error: 'Not found' })
  assert.equal((await app.inject({ method: 'POST', url: '/shared/abc' })).statusCode, 404)
  assert.equal((await app.inject({ url: '/api/workspaces' })).statusCode, 401)
})
