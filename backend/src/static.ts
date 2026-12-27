import { readdir, readFile } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}
const compressible = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt', '.webmanifest'])

interface Asset { type: string; cache: string; raw: Buffer; br?: Buffer; gzip?: Buffer }

async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(entries.map(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : Promise.resolve(entry.isFile() ? [path] : [])
  }))
  return nested.flat()
}

/** Loads the built web app into memory, pre-compressed, keyed by URL path. */
export async function loadSite(dir: string): Promise<Map<string, Asset>> {
  const site = new Map<string, Asset>()
  for (const path of await files(dir)) {
    const url = '/' + relative(dir, path).split(sep).join('/')
    const ext = extname(path).toLowerCase()
    const raw = await readFile(path)
    // Vite fingerprints everything under /assets, so those never change at a given URL.
    const cache = url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
    const asset: Asset = { type: types[ext] ?? 'application/octet-stream', cache, raw }
    if (compressible.has(ext) && raw.length > 1024) {
      asset.br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
      asset.gzip = gzipSync(raw, { level: 9 })
    }
    site.set(url, asset)
  }
  if (!site.has('/index.html')) throw new Error('The web build has no index.html')
  return site
}

function send(request: FastifyRequest, reply: FastifyReply, asset: Asset) {
  const accepts = String(request.headers['accept-encoding'] ?? '')
  const [body, encoding] = asset.br && /\bbr\b/.test(accepts) ? [asset.br, 'br']
    : asset.gzip && /\bgzip\b/.test(accepts) ? [asset.gzip, 'gzip'] : [asset.raw, undefined]
  reply.header('content-type', asset.type).header('cache-control', asset.cache)
    .header('x-content-type-options', 'nosniff').header('vary', 'accept-encoding')
  if (encoding) reply.header('content-encoding', encoding)
  return reply.send(body)
}

/**
 * Serves the single-page app from the API process, for hosts that run one container
 * (Caddy does this job in the compose stack). Unknown /api paths keep their JSON 404.
 */
export function serveSite(app: FastifyInstance, site: Map<string, Asset>) {
  const index = site.get('/index.html')!
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0]
    if ((request.method !== 'GET' && request.method !== 'HEAD') || path === '/api' || path.startsWith('/api/')) {
      return reply.code(404).send({ error: 'Not found' })
    }
    let decoded: string
    try { decoded = decodeURIComponent(path) } catch { return reply.code(400).send({ error: 'Invalid request' }) }
    const asset = site.get(decoded)
    if (asset) return send(request, reply, asset)
    // Client-side routes have no file extension; a missing file with one is a real 404.
    if (extname(decoded)) return reply.code(404).send({ error: 'Not found' })
    return send(request, reply, index)
  })
}
