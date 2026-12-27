import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'pg'
import { checkBrowserRequest } from '../auth/browser.ts'
import { sessionCookie } from '../auth/sessions.ts'
import { allows } from '../boards/access.ts'
import { canvasRole } from '../boards/canvas-store.ts'
import { CanvasError } from '../boards/canvas-model.ts'

const maxAudio = 2 * 1024 * 1024
const formats = ['audio/webm', 'audio/ogg', 'audio/mp4']
const params = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } }

export const voiceRoutes: FastifyPluginAsync<{ db: Pool; origin: string }> = async (app, { db, origin }) => {
  const configured = process.env.MIRRO_VOICE_URL
  const target = configured ? new URL(configured) : undefined
  if (target && (!['http:', 'https:'].includes(target.protocol) || target.username || target.password ||
    target.pathname !== '/' || target.search || target.hash)) throw new Error('Invalid voice service origin')
  let inFlight = 0
  const uploading = new Set<string>()
  app.addHook('onRequest', checkBrowserRequest(origin))
  app.addContentTypeParser(formats, { parseAs: 'buffer', bodyLimit: maxAudio }, (_request, data, done) => done(null, data))
  async function authorize(board: string, token?: string) {
    if (!allows(await canvasRole(db, board, token), 'editCanvas')) throw new CanvasError(403)
  }
  app.get<{ Params: { id: string } }>('/boards/:id/voice', { schema: { params } }, async request => {
    await authorize(request.params.id, request.cookies[sessionCookie])
    return { enabled: Boolean(target) }
  })
  app.post<{ Params: { id: string }; Body: Buffer }>('/boards/:id/voice', {
    bodyLimit: maxAudio, schema: { params },
    preParsing: async request => { await authorize(request.params.id, request.cookies[sessionCookie]) },
  }, async request => {
    if (!target) throw new CanvasError(503)
    const token = request.cookies[sessionCookie]!
    if (!Buffer.isBuffer(request.body) || request.body.length < 12) throw new CanvasError(400)
    if (inFlight >= 2 || uploading.has(token)) throw new CanvasError(429)
    const data = request.body
    const format = request.headers['content-type']?.split(';')[0]
    if (!(format === 'audio/webm' && data.readUInt32BE(0) === 0x1a45dfa3 ||
      format === 'audio/ogg' && data.toString('ascii', 0, 4) === 'OggS' ||
      format === 'audio/mp4' && data.toString('ascii', 4, 8) === 'ftyp')) throw new CanvasError(400)
    inFlight++
    uploading.add(token)
    try {
      let result: unknown
      try {
        const response = await fetch(new URL('/transcribe', target), {
          method: 'POST', headers: { 'Content-Type': format }, body: new Uint8Array(data),
          signal: AbortSignal.timeout(45_000), redirect: 'error',
        })
        if (!response.ok) {
          void response.body?.cancel().catch(() => {})
          throw new CanvasError(response.status === 429 ? 429 : 502)
        }
        result = await response.json()
      } catch (error) { throw error instanceof CanvasError ? error : new CanvasError(502) }
      await authorize(request.params.id, token)
      if (!result || typeof result !== 'object' || !('text' in result) || typeof result.text !== 'string' || result.text.length > 2000) {
        throw new CanvasError(502)
      }
      return { text: result.text.trim() }
    } finally { inFlight--; uploading.delete(token) }
  })
}
