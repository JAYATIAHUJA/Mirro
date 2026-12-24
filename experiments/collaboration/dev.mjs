import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createSyncServer } from './server.mjs'

const origin = 'http://127.0.0.1:5190'
const sync = createSyncServer(5191, origin)
await sync.listen()
const web = await createServer({
  configFile: false,
  root: fileURLToPath(new URL('.', import.meta.url)),
  server: { host: '127.0.0.1', port: 5190, strictPort: true, hmr: false, fs: { strict: true, allow: [fileURLToPath(new URL('.', import.meta.url))] } },
})
try {
  await web.listen()
} catch (error) {
  await Promise.all([web.close(), sync.destroy()])
  throw error
}
console.log(`Collaboration demo: ${origin} (WebSocket: ${sync.webSocketURL})`)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await Promise.all([web.close(), sync.destroy()])
  })
}
