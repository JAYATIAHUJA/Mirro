import { useEffect, useRef, useState } from 'react'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { IndexeddbPersistence } from 'y-indexeddb'
import * as Y from 'yjs'
import type { CanvasObject, BoardAction } from '../board/model'
import type { WorldPoint } from '../board/geometry'
import { editorOrigin, editSharedObjects, readSharedObjects, sharedObjects } from './sharedDocument'

export type Cursor = { id: number; label: string; point?: WorldPoint }
const validPoint = (value: unknown): value is WorldPoint => Boolean(value && typeof value === 'object'
  && 'x' in value && 'y' in value && [value.x, value.y].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7))

export function useSharedCanvas(id: string, userId: string, writable: boolean, active: boolean) {
  const [objects, setObjects] = useState<CanvasObject[]>([])
  const [synced, setSynced] = useState(false)
  const [ready, setReady] = useState(false)
  const [pending, setPending] = useState(true)
  const [cursors, setCursors] = useState<Cursor[]>([])
  const [history, setHistory] = useState({ undo: false, redo: false })
  const session = useRef<{ doc: Y.Doc; undo: Y.UndoManager; provider: HocuspocusProvider; ready: boolean }>(null)
  useEffect(() => {
    if (!active) return
    // This effect replaces the external room; indicators from its predecessor are stale.
    // eslint-disable-next-line react/set-state-in-effect
    setSynced(false)
    setReady(false)
    setHistory({ undo: false, redo: false })
    const doc = new Y.Doc()
    const map = sharedObjects(doc)
    const read = () => setObjects(readSharedObjects(doc))
    map.observeDeep(read)
    const undo = new Y.UndoManager(map, { trackedOrigins: new Set([editorOrigin]), captureTimeout: 500 })
    const trackHistory = () => setHistory({ undo: undo.canUndo(), redo: undo.canRedo() })
    undo.on('stack-item-added', trackHistory)
    undo.on('stack-item-popped', trackHistory)
    const storage = writable && typeof indexedDB !== 'undefined' ? new IndexeddbPersistence(`mirro-shared:${userId}:${id}`, doc) : undefined
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    let provider: HocuspocusProvider | undefined
    let disposed = false
    function connect() {
      if (disposed || provider) return
      provider = new HocuspocusProvider({
        url: `${protocol}//${location.host}/api/sync/${id}`, name: id, document: doc,
        onSynced: ({ state }) => {
          if (disposed) return
          setSynced(state)
          if (state && session.current?.doc === doc) {
            session.current.ready = true
            setReady(true)
            read()
          }
        },
        onClose: ({ event }) => {
          if (disposed) return
          setSynced(false)
          setCursors([])
          if (event.code === 4403 && session.current?.doc === doc) {
            session.current.ready = false
            setReady(false)
          }
        },
        onUnsyncedChanges: ({ number }) => { if (!disposed) setPending(number > 0) },
        onAwarenessChange: () => {
          if (disposed) return
          const next: Cursor[] = []
          for (const [client, state] of provider?.awareness?.getStates() ?? []) {
            if (client !== doc.clientID && typeof state.label === 'string') {
              next.push({ id: client, label: state.label.slice(0, 40), point: validPoint(state.cursor) ? state.cursor : undefined })
            }
          }
          setCursors(next)
        },
      })
      session.current = { doc, undo, provider, ready: false }
      provider.setAwarenessField('cursor', null)
    }
    // Page reload must not try to upload the entire cached board to a socket.
    // Hydrate before the handshake, which sends only the missing local edits.
    let fallback: ReturnType<typeof setTimeout> | undefined
    if (!storage) connect()
    else {
      fallback = setTimeout(() => {
        if (!storage.synced) void storage.destroy().catch(() => {})
        connect()
      }, 1000)
      void storage.whenSynced.then(() => { clearTimeout(fallback); connect() })
    }
    return () => {
      disposed = true
      clearTimeout(fallback)
      session.current = null
      provider?.destroy()
      undo.destroy()
      void storage?.destroy().catch(() => {})
      doc.destroy()
    }
  }, [id, userId, writable, active])

  return {
    objects, ready, synced, pending, cursors, history,
    /** Several actions form one undo step; `merge` joins continuous edits (typing, colour drags) until closeGroup. */
    edit(input: BoardAction | BoardAction[], merge = false) {
      const current = session.current
      const actions = Array.isArray(input) ? input : [input]
      if (!writable || !current?.ready || !actions.length) return
      const grouped = merge || (actions.length === 1 && actions[0]!.type === 'object/textChanged')
      if (!grouped) current.undo.stopCapturing()
      current.doc.transact(() => { for (const action of actions) editSharedObjects(current.doc, action) }, editorOrigin)
      if (!grouped) current.undo.stopCapturing()
    },
    closeGroup() { session.current?.undo.stopCapturing() },
    undo() { if (writable && session.current?.ready) session.current.undo.undo() },
    redo() { if (writable && session.current?.ready) session.current.undo.redo() },
    point(point: WorldPoint | null) {
      const provider = session.current?.provider
      if (provider?.synced && (point === null || validPoint(point))) provider.setAwarenessField('cursor', point)
    },
  }
}
