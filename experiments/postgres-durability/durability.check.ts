import assert from 'node:assert/strict'
import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import { startPostgres } from './postgres.ts'
import { compact, initialize, load, openPool } from './store.ts'

async function until(description: string, check: () => unknown | Promise<unknown>) {
  const end = Date.now() + 4500
  while (!await check()) {
    assert.ok(Date.now() < end, `Timed out: ${description}`)
    await delay(10)
  }
}

function connect(port: number, name: string, document = new Y.Doc()) {
  let closed: string | undefined
  const provider = new HocuspocusProvider({
    name,
    document,
    url: `ws://127.0.0.1:${port}`,
    awareness: null,
    onClose({ event }) {
      closed = event.reason
    },
  })
  return { document, provider, text: document.getText('note'), closed: () => closed }
}

const sameDocument = (actual: Y.Doc, expected: Y.Doc) => {
  assert.deepEqual(Y.encodeStateAsUpdate(actual), Y.encodeStateAsUpdate(expected))
}

test('PostgreSQL persistence through the real Hocuspocus sync protocol', async t => {
  const postgres = await startPostgres()
  Object.assign(process.env, postgres.env)
  const pool = openPool()
  const clients = new Set<ReturnType<typeof connect>>()
  const workers = new Set<ChildProcess>()
  t.after(async () => {
    try {
      for (const client of clients) {
        client.provider.destroy()
        client.document.destroy()
      }
      for (const child of workers) await kill(child)
      await pool.end()
    } finally {
      await postgres.stop()
      delete process.env.MIRRO_PG_PORT
      delete process.env.MIRRO_PG_PASSWORD
    }
  })
  await initialize(pool)
  const { rows: [settings] } = await pool.query("SELECT current_setting('fsync') AS fsync, version() AS version")
  assert.equal(settings.fsync, 'on')
  t.diagnostic(settings.version)

  async function kill(child: ChildProcess) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      assert.ok(child.kill('SIGKILL'))
      await exited
    }
    workers.delete(child)
  }

  async function worker(mode: 'stock' | 'incremental') {
    const child = fork(fileURLToPath(new URL('./worker.ts', import.meta.url)), [mode, '0'])
    workers.add(child)
    const events: { event: string; port?: number }[] = []
    child.on('message', message => events.push(message as typeof events[number]))
    child.on('error', error => t.diagnostic(error.message))
    await until(`${mode} worker bound to loopback`, () => events.some(e => e.event === 'ready'))
    return { child, port: events.find(e => e.event === 'ready')!.port!, events }
  }

  async function client(port: number, id: string, document?: Y.Doc) {
    const client = connect(port, id, document)
    clients.add(client)
    await until('provider initial sync and update ack', () => client.provider.synced && !client.provider.hasUnsyncedChanges)
    return client
  }

  async function databaseDocument(id: string) {
    const doc = new Y.Doc()
    try {
      await load(pool, id, doc)
      return { text: doc.getText('note').toString(), state: Y.encodeStateAsUpdate(doc) }
    } finally {
      doc.destroy()
    }
  }

  async function ledger(id: string) {
    const { rows: [row] } = await pool.query<{ covered: string, next: string, tail: string }>(`
      SELECT covered_seq AS covered, next_seq AS next,
             (SELECT count(*) FROM updates WHERE document_id = $1) AS tail
      FROM documents WHERE id = $1
    `, [id])
    return row
  }

  await t.test('stock hook writes on flush but loses a protocol-acknowledged edit before the debounce', async () => {
    const id = 'durability-stock'
    const server = await worker('stock')
    const writer = await client(server.port, id)
    const observer = await client(server.port, id)
    writer.text.insert(0, 'base')
    await until('base accepted', () => !writer.provider.hasUnsyncedChanges)
    server.child.send('flush')
    await until('stock snapshot actually stored', async () => (await databaseDocument(id)).text === 'base')
    writer.text.insert(4, ' lost')
    assert.ok(writer.provider.hasUnsyncedChanges)
    await until('stock ack and peer publication', () =>
      !writer.provider.hasUnsyncedChanges && observer.text.toString() === 'base lost')
    await kill(server.child)
    writer.provider.destroy()
    observer.provider.destroy()
    const restarted = await worker('stock')
    const fresh = await client(restarted.port, id)
    assert.equal(fresh.text.toString(), 'base')
    assert.equal((await databaseDocument(id)).text, 'base')
    await kill(restarted.child)
    fresh.provider.destroy()
  })

  await t.test('incremental ack survives abrupt backend termination without any client replay', async () => {
    const id = 'durability-restart'
    const server = await worker('incremental')
    const writer = await client(server.port, id)
    const observer = await client(server.port, id)
    writer.text.insert(0, 'ABCDE')
    await until('insert acknowledged', () => !writer.provider.hasUnsyncedChanges && observer.text.toString() === 'ABCDE')
    observer.text.delete(3, 1)
    assert.ok(observer.provider.hasUnsyncedChanges)
    await until('delete acknowledged', () => !observer.provider.hasUnsyncedChanges)
    await kill(server.child)
    writer.provider.destroy()
    observer.provider.destroy()
    assert.equal((await databaseDocument(id)).text, 'ABCE')
    assert.deepEqual(await ledger(id), { covered: '0', next: '3', tail: '2' })
    const restarted = await worker('incremental')
    const fresh = await client(restarted.port, id)
    assert.equal(fresh.text.toString(), 'ABCE')
    sameDocument(fresh.document, observer.document)
    await kill(restarted.child)
    fresh.provider.destroy()
  })

  await t.test('a rejected database insert is never acknowledged or broadcast; reconnect merges retained edits', async () => {
    const id = 'durability-retry'
    const server = await worker('incremental')
    const writer = await client(server.port, id)
    const peer = await client(server.port, id)
    writer.text.insert(0, 'ABCDE')
    await until('shared starting text', () => !writer.provider.hasUnsyncedChanges && peer.text.toString() === 'ABCDE')
    await pool.query("ALTER TABLE updates ADD CONSTRAINT injected_failure CHECK (document_id <> 'durability-retry') NOT VALID")
    try {
      writer.text.insert(2, 'x')
      assert.ok(writer.provider.hasUnsyncedChanges)
      await until('database failure rejects logical room connection', () =>
        writer.closed() === 'Update not confirmed by database' &&
        server.events.some(e => e.event === 'write-rejected'))
      assert.ok(writer.provider.hasUnsyncedChanges)
      assert.equal(writer.text.toString(), 'ABxCDE')
      assert.equal(peer.text.toString(), 'ABCDE')
      assert.equal((await databaseDocument(id)).text, 'ABCDE')
      assert.deepEqual(await ledger(id), { covered: '0', next: '2', tail: '1' })
    } finally {
      writer.provider.destroy()
      await pool.query('ALTER TABLE updates DROP CONSTRAINT injected_failure')
    }
    peer.text.delete(3, 1)
    await until('online peer deletes offline character', () => !peer.provider.hasUnsyncedChanges)
    const returning = await client(server.port, id, writer.document)
    await until('offline edit merged on reconnect', () => returning.text.toString() === 'ABxCE' && peer.text.toString() === 'ABxCE')
    sameDocument(peer.document, returning.document)
    assert.equal((await databaseDocument(id)).text, 'ABxCE')
    await kill(server.child)
    returning.provider.destroy()
    peer.provider.destroy()
  })

  await t.test('compaction rollback and retry preserve a racing, unacknowledged append', async () => {
    const id = 'durability-compaction'
    const server = await worker('incremental')
    const left = await client(server.port, id)
    const right = await client(server.port, id)
    left.text.insert(0, 'ABCDE')
    await until('compaction baseline', () => !left.provider.hasUnsyncedChanges && right.text.toString() === 'ABCDE')
    await assert.rejects(compact(pool, id, async () => { throw new Error('injected rollback') }), /injected rollback/)
    assert.deepEqual(await ledger(id), { covered: '0', next: '2', tail: '1' })
    assert.equal((await databaseDocument(id)).text, 'ABCDE')
    let release!: () => void
    let entered!: () => void
    const inside = new Promise<void>(resolve => { entered = resolve })
    const barrier = new Promise<void>(resolve => { release = resolve })
    const compacting = compact(pool, id, async () => { entered(); await barrier })
    // If compaction fails before the barrier, propagate its error instead of hanging.
    try {
      await Promise.race([inside, compacting])
      right.text.delete(3, 1)
      await until('server append blocked by the actual PostgreSQL row lock', async () => {
        const { rows: [row] } = await pool.query(`
          SELECT EXISTS (
            SELECT FROM pg_stat_activity
            WHERE datname = current_database() AND pid <> pg_backend_pid()
              AND cardinality(pg_blocking_pids(pid)) > 0
          ) AS blocked
        `)
        return row.blocked
      })
      assert.ok(right.provider.hasUnsyncedChanges)
      assert.equal(left.text.toString(), 'ABCDE')
    } finally {
      release()
      assert.equal(await compacting, '1')
    }
    await until('append after compaction acknowledged', () => !right.provider.hasUnsyncedChanges && left.text.toString() === 'ABCE')
    assert.deepEqual(await ledger(id), { covered: '1', next: '3', tail: '1' })
    await kill(server.child)
    left.provider.destroy()
    right.provider.destroy()
    const persisted = await databaseDocument(id)
    assert.equal(persisted.text, 'ABCE')
    assert.deepEqual(persisted.state, Y.encodeStateAsUpdate(right.document))
    const restarted = await worker('incremental')
    const fresh = await client(restarted.port, id)
    sameDocument(fresh.document, right.document)
    assert.equal(await compact(pool, id), '2')
    assert.equal(await compact(pool, id), '2')
    assert.deepEqual(await ledger(id), { covered: '2', next: '3', tail: '0' })
    assert.deepEqual((await databaseDocument(id)).state, persisted.state)
  })
})
