import { useEffect, useRef, useState } from 'react'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import type { CanvasObject } from '../board/model'

const defaults = {
  fill: '#f6e8b6', stroke: '#a8a1b7', strokeWidth: 1, textColor: '#28272e',
  fontSize: 15, textAlign: 'left', arrowHead: 'none',
} as const

export function useSharedCanvas(id: string, active = true) {
  const [objects, setObjects] = useState<CanvasObject[]>([])
  const [synced, setSynced] = useState(false)
  const [pending, setPending] = useState(true)
  const mapRef = useRef<Y.Map<Y.Map<unknown>> | null>(null)
  useEffect(() => {
    if (!active) return
    const doc = new Y.Doc()
    const map = doc.getMap<Y.Map<unknown>>('objects')
    mapRef.current = map
    const read = () => setObjects([...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, value]) => {
      const object = value.toJSON()
      // The server validates the CRDT record before publishing it.
      return { ...defaults, ...object, id, type: object.type === 'rect' ? 'rectangle' : object.type } as unknown as CanvasObject
    }))
    map.observeDeep(read)
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const provider = new HocuspocusProvider({
      url: `${protocol}//${location.host}/api/sync/${id}`, name: id, document: doc, awareness: null,
      onSynced: ({ state }) => { setSynced(state); read() },
      onClose: () => setSynced(false),
      onUnsyncedChanges: ({ number }) => setPending(number > 0),
    })
    return () => {
      mapRef.current = null
      provider.destroy()
      doc.destroy()
    }
  }, [id, active])
  return {
    objects, synced, pending,
    renameFrame(id: string, label: string) {
      const frame = mapRef.current?.get(id)
      const text = frame?.get('text')
      if (frame?.get('type') !== 'frame' || !(text instanceof Y.Text) || text.toString() === label) return
      text.doc?.transact(() => { text.delete(0, text.length); text.insert(0, label) })
    },
    addNote(x: number, y: number) {
      const id = crypto.randomUUID()
      mapRef.current?.set(id, new Y.Map<unknown>([
        ['type', 'sticky'], ['x', x], ['y', y], ['w', 220], ['h', 160], ['text', new Y.Text('New note')],
      ]))
      return id
    },
  }
}
