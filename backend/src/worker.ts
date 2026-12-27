import { ollamaProvider } from './ai/provider.ts'
import { startAiWorker } from './ai/worker.ts'
import { openDatabase, requireSchema } from './db.ts'

const provider = ollamaProvider()
if (!provider) throw new Error('MIRRO_AI_MODEL is required for the AI worker')
const db = openDatabase()
db.on('error', () => console.error('AI worker database connection failed'))
try {
  await requireSchema(db)
  const stop = startAiWorker(db, provider, () => console.error('AI worker operation failed'))
  const shutdown = async () => { await stop(); await db.end() }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    void shutdown().catch(() => { process.exitCode = 1 })
  })
} catch {
  console.error('AI worker startup failed. Check the database and model configuration.')
  await db.end()
  process.exitCode = 1
}
