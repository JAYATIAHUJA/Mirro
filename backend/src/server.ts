import { isIP } from 'node:net'
import { createApp } from './app.ts'
import { openDatabase, requireSchema } from './db.ts'
import { configuredProvider } from './ai/provider.ts'
import { startAiWorker } from './ai/worker.ts'
import { loadSite, serveSite } from './static.ts'

function readConfiguration() {
  // Render sets RENDER_EXTERNAL_URL to the service's public https URL.
  const value = process.env.MIRRO_ORIGIN ?? process.env.RENDER_EXTERNAL_URL?.replace(/\/$/, '')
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
  // Managed platforms put a load balancer with changing addresses in front of the app, so trust a hop count instead.
  const hops = process.env.MIRRO_TRUST_PROXY_HOPS
  if (hops !== undefined && (!/^[1-9]$/.test(hops) || trusted.length)) {
    throw new Error('MIRRO_TRUST_PROXY_HOPS must be 1-9 and cannot be combined with MIRRO_TRUSTED_PROXIES')
  }
  const trustProxy = hops ? (_address: string, hop: number) => hop < Number(hops) : trusted.length ? trusted : false as const
  return { origin, port, host: process.env.HOST ?? '127.0.0.1', trustProxy, site: process.env.MIRRO_STATIC_DIR }
}

const { origin, port, host, trustProxy, site } = readConfiguration()
const ai = configuredProvider()
const provider = ai?.provider
const db = openDatabase()
const app = createApp(db, origin, { logger: true, trustProxy }, ai ? ai.engine === 'rules' ? 'rules' : true : false)
db.on('error', () => app.log.error('Idle database connection failed'))

try {
  await requireSchema(db)
  if (site) serveSite(app, await loadSite(site))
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
