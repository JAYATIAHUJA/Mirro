import { Server } from '@hocuspocus/server'
import { messageYjsSyncStep2, messageYjsUpdate } from 'y-protocols/sync'
import { append, load, openPool, stockSnapshot } from './store.ts'

// This worker is intentionally local and accessible only from the test harness.
if (!process.send || !['stock', 'incremental'].includes(process.argv[2])) throw new Error('Run via the test harness')
const stock = process.argv[2] === 'stock'
const pool = openPool()
const server = new Server({
  address: '127.0.0.1',
  port: Number(process.argv[3]),
  stopOnSignals: false,
  quiet: true,
  debounce: 30_000,
  maxDebounce: 30_000,
  websocketOptions: { maxPayload: 1024 * 1024 },
  async onConnect({ documentName, requestHeaders }) {
    if (!/^durability-[a-z-]+$/.test(documentName) || requestHeaders.has('origin')) {
      throw { code: 4403, reason: 'Test client only' }
    }
  },
  async onLoadDocument({ documentName, document }) {
    await load(pool, documentName, document)
  },
  async beforeSync({ documentName, connection, type, payload }) {
    if (stock || connection.readOnly || (type !== messageYjsSyncStep2 && type !== messageYjsUpdate)) return
    try {
      await append(pool, documentName, payload)
    } catch {
      process.send?.({ event: 'write-rejected', documentName })
      throw { code: 1011, reason: 'Update not confirmed by database' }
    }
  },
  async onStoreDocument({ documentName, document }) {
    if (stock) await stockSnapshot(pool, documentName, document)
  },
})

await server.listen()
process.send({ event: 'ready', port: server.address.port })
if (stock) process.on('message', message => {
  if (message === 'flush') server.hocuspocus.flushPendingStores()
})
