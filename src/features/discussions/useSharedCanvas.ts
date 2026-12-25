import { useEffect, useRef, useState } from 'react'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import type { CanvasObject, ConnectorEndpoint } from '../board/model'
import type { Bounds } from '../board/geometry'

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
    editLabel(id: string, label: string) {
      const text = mapRef.current?.get(id)?.get('text')
      if (!(text instanceof Y.Text) || label.length > 20_000) return
      const before = Array.from(text.toString()), after = Array.from(label)
      let start = 0, end = 0
      while (start < before.length && start < after.length && before[start] === after[start]) start++
      while (end < before.length - start && end < after.length - start &&
        before[before.length - 1 - end] === after[after.length - 1 - end]) end++
      const at = before.slice(0, start).join('').length
      text.doc?.transact(() => {
        const count = before.slice(start, before.length - end).join('').length
        if (count) text.delete(at, count)
        const inserted = after.slice(start, after.length - end).join('')
        if (inserted) text.insert(at, inserted)
      })
    },
    moveObjects(ids: string[], dx: number, dy: number) {
      const map = mapRef.current
      if (!map || !Number.isFinite(dx) || !Number.isFinite(dy)) return
      const clamp = (n: number) => Math.max(-1e7, Math.min(1e7, n))
      map.doc?.transact(() => {
        for (const id of new Set(ids)) {
          const item = map.get(id)
          if (!item) continue
          if (item.get('type') === 'connector') {
            for (const field of ['start', 'end'] as const) {
              const end = item.get(field) as ConnectorEndpoint
              if (end.kind === 'free') item.set(field, { kind: 'free', x: clamp(end.x + dx), y: clamp(end.y + dy) })
            }
          } else {
            item.set('x', clamp(Number(item.get('x')) + dx))
            item.set('y', clamp(Number(item.get('y')) + dy))
          }
        }
      })
    },
    resizeObject(id: string, bounds: Bounds) {
      const item = mapRef.current?.get(id)
      if (!item || item.get('type') === 'connector' || bounds.w <= 0 || bounds.h <= 0
        || Object.values(bounds).some(n => !Number.isFinite(n) || Math.abs(n) > 1e7)) return
      item.doc?.transact(() => Object.entries(bounds).forEach(([key, value]) => item.set(key, value)))
    },
    editEndpoint(id: string, endpoint: 'start' | 'end', value: ConnectorEndpoint) {
      const map = mapRef.current
      const item = map?.get(id)
      if (item?.get('type') !== 'connector') return
      if (value.kind === 'bound' ? !map?.has(value.targetId) || map.get(value.targetId)?.get('type') === 'connector'
        : [value.x, value.y].some(n => !Number.isFinite(n) || Math.abs(n) > 1e7)) return
      item.set(endpoint, value)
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
