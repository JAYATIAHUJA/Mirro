import { isIP } from 'node:net'
import { createApp } from './app.ts'
import { openDatabase, requireSchema } from './db.ts'
import { configuredProvider } from './ai/provider.ts'
import { startAiWorker } from './ai/worker.ts'

function readConfiguration() {
  const value = process.env.MIRRO_ORIGIN
  if (!value) throw new Error('MIRRO_ORIGIN is required')
  const { origin, protocol, hostname } = new URL(value)
  const isLocalHttp = protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
  if (origin !== value || (protocol !== 'https:' && !(isLocalHttp && process.env.NODE_ENV !== 'production'))) {
    throw new Error('MIRRO_ORIGIN must be a canonical HTTPS origin (loopback HTTP is development-only)')
  }
  const port = Number(process.env.PORT ?? 3001)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
  const trusted = process.env.MIRRO_TRUSTED_PROXIES?.split(',').map(ip => ip.trim()) ?? []
  if (trusted.some(ip => !isIP(ip))) throw new Error('MIRRO_TRUSTED_PROXIES must contain exact IP addresses')
  return { origin, port, host: process.env.HOST ?? '127.0.0.1', trustProxy: trusted.length ? trusted : false as const }
}

const { origin, port, host, trustProxy } = readConfiguration()
const ai = configuredProvider()
const provider = ai?.provider
const db = openDatabase()
const app = createApp(db, origin, { logger: true, trustProxy }, ai ? ai.engine === 'rules' ? 'rules' : true : false)
db.on('error', () => app.log.error('Idle database connection failed'))

try {
  await requireSchema(db)
  await app.listen({ port, host })
  const stopWorker = provider && process.env.MIRRO_AI_IN_PROCESS !== '0'
    ? startAiWorker(db, provider, () => app.log.error('AI job worker database operation failed')) : undefined
  async function stop() {
    try { await stopWorker?.(); await app.close() } finally { await db.end() }
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void stop().catch(() => { process.exitCode = 1 }) })
  }
} catch {
  app.log.error('Backend startup failed. Check database connectivity, migrations, and listener configuration.')
  await app.close()
  await db.end()
  process.exitCode = 1
}
