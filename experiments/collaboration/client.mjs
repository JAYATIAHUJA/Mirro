import { HocuspocusProvider } from '@hocuspocus/provider'
import { createBoard } from './board.mjs'

export function createClient({ room, name, url, onConnection = () => {} }) {
  const board = createBoard()
  let status = 'connecting'
  let synced = false
  const connection = () => ({ status, synced })
  const provider = new HocuspocusProvider({
    url,
    name: room,
    document: board.document,
    onStatus(event) {
      status = event.status
      if (status !== 'connected') synced = false
      onConnection(connection())
    },
    onSynced(event) {
      synced = event.state
      // Re-advertise with a fresh clock after the old socket's presence was removed.
      if (synced) provider.awareness.setLocalState({ name, cursor: null })
      onConnection(connection())
    },
  })

  return {
    board,
    connection,
    connect: () => provider.connect(),
    disconnect() {
      provider.awareness.setLocalState(null)
      provider.disconnect()
    },
    awareness: provider.awareness,
    cursor: (cursor) => provider.setAwarenessField('cursor', cursor),
    destroy() {
      provider.destroy()
      board.document.destroy()
    },
  }
}
