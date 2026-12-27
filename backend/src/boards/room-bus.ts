import { randomUUID } from 'node:crypto'
import { createClient } from 'redis'

const channel = 'mirro:rooms:v1'
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
type Event = { boardId: string; source: string; presence?: string }

export async function openRoomBus(url: string, notify: (event: Event) => void, onError: () => void) {
  const source = randomUUID()
  const publisher = createClient({ url, disableOfflineQueue: true, socket: { connectTimeout: 2000 } })
  const subscriber = publisher.duplicate()
  publisher.on('error', onError)
  subscriber.on('error', onError)
  const close = () => {
    if (subscriber.isOpen) subscriber.destroy()
    if (publisher.isOpen) publisher.destroy()
  }
  const deadline = setTimeout(close, 5000)
  try {
    await Promise.all([publisher.connect(), subscriber.connect()])
    await subscriber.subscribe(channel, message => {
      if (message.length > 65_536) return
      let event: Event
      try { event = JSON.parse(message) } catch { return }
      if (event && event.source !== source && typeof event.boardId === 'string' && uuid.test(event.boardId)
        && (event.presence === undefined || typeof event.presence === 'string')) notify(event)
    })
  } catch (error) {
    close()
    throw error
  } finally { clearTimeout(deadline) }
  return {
    send(boardId: string, presence?: Uint8Array) {
      const event = { boardId, source, presence: presence && Buffer.from(presence).toString('base64') }
      void publisher.publish(channel, JSON.stringify(event)).catch(onError)
    },
    close,
  }
}
