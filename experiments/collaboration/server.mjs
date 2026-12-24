import { Server } from '@hocuspocus/server'

export function createSyncServer(port, browserOrigin) {
  return new Server({
    address: '127.0.0.1',
    port,
    quiet: true,
    stopOnSignals: false,
    websocketOptions: { maxPayload: 1024 * 1024 },
    async onConnect({ documentName, requestHeaders }) {
      if (!/^demo-[a-z0-9-]{1,64}$/.test(documentName)
        || (browserOrigin && requestHeaders.get('origin') !== browserOrigin)) {
        throw { code: 4403, reason: 'Not a local demo room' }
      }
    },
  })
}
