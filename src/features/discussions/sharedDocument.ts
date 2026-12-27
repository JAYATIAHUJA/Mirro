import * as Y from 'yjs'
import { boardReducer, getMovementIds, type BoardAction, type CanvasObject } from '../board/model'
import { getConnectorPoints, type WorldPoint } from '../board/geometry'
import type { Tool } from '../board/BoardToolbar'

const defaults = {
  fill: '#f6e8b6', stroke: '#a8a1b7', strokeWidth: 1, textColor: '#28272e',
  fontSize: 15, textAlign: 'left', arrowHead: 'none',
} as const

export const sharedObjects = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('objects')
export const editorOrigin = Symbol('mirro editor')

export function readSharedObjects(doc: Y.Doc): CanvasObject[] {
  const z = (record: Y.Map<unknown>) => { const value = record.get('z'); return typeof value === 'number' ? value : 0 }
  return [...sharedObjects(doc)].sort(([a, first], [b, second]) => z(first) - z(second) || a.localeCompare(b)).map(([id, record]) => {
    const value = record.toJSON()
    return { ...defaults, ...value, id, type: value.type === 'rect' ? 'rectangle' : value.type } as unknown as CanvasObject
  })
}

function changeText(text: Y.Text, value: string) {
  const before = [...text.toString()], after = [...value]
  let start = 0, end = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  while (end < before.length - start && end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  const at = before.slice(0, start).join('').length
  const count = before.slice(start, before.length - end).join('').length
  if (count) text.delete(at, count)
  const inserted = after.slice(start, after.length - end).join('')
  if (inserted) text.insert(at, inserted)
}

const limit = (n: number) => Math.max(-1e7, Math.min(1e7, n))

export function editSharedObjects(doc: Y.Doc, action: BoardAction) {
  const map = sharedObjects(doc)
  const previous = readSharedObjects(doc)
  const board = { title: '', objects: previous }
  let next = board
  if (action.type === 'objects/moved') {
    const moving = new Set(getMovementIds(board, action.ids))
    for (const object of previous) {
      if (object.type !== 'connector' || !moving.has(object.id)) continue
      const points = getConnectorPoints(object, previous)
      for (const [i, name] of (['start', 'end'] as const).entries()) {
        const endpoint = object[name]
        if (endpoint.kind === 'bound' && !moving.has(endpoint.targetId)) next = boardReducer(next, {
          type: 'connector/endpointChanged', id: object.id, endpointName: name,
          endpoint: { kind: 'free', ...points[i] },
        })
      }
    }
  }
  next = boardReducer(next, action)
  const byId = new Map(previous.map(item => [item.id, item]))
  if (action.type === 'objects/layerChanged') {
    next = { ...next, objects: next.objects.map((item, index) => item.z === index + 1 ? item : { ...item, z: index + 1 }) }
  } else if (action.type === 'object/added' || action.type === 'objects/added') {
    let top = previous.reduce((max, item) => Math.max(max, item.z ?? 0), 0)
    next = { ...next, objects: next.objects.map(item => byId.has(item.id) ? item : { ...item, z: ++top }) }
  }
  const retained = new Set(next.objects.map(item => item.id))
  doc.transact(() => {
    for (const id of map.keys()) if (!retained.has(id)) map.delete(id)
    for (const item of next.objects) {
      const { id, text, type, ...fields } = item
      const before = byId.get(id)
      if (before === item) continue
      const record = map.get(id)
      if (!record) {
        map.set(id, new Y.Map<unknown>([
          ...Object.entries(fields).filter(([, value]) => value !== undefined),
          ['type', type === 'rectangle' ? 'rect' : type], ['text', new Y.Text(text.slice(0, 20_000))],
        ]))
        continue
      }
      const changed = before as unknown as Record<string, unknown>
      const entries = fields as Record<string, unknown>
      for (const key of Object.keys(changed)) {
        if (key !== 'id' && key !== 'type' && key !== 'text' && entries[key] === undefined && record.has(key)) {
          record.delete(key)
        }
      }
      for (const [key, raw] of Object.entries(fields)) {
        if (raw === undefined || JSON.stringify(changed[key]) === JSON.stringify(raw)) continue
        const value = ['x', 'y', 'w', 'h'].includes(key) ? limit(raw as number) : raw
        record.set(key, value)
      }
      if (before!.text !== text) changeText(record.get('text') as Y.Text, text.slice(0, 20_000))
    }
  }, editorOrigin)
}

export function makeBox(tool: Tool, point: WorldPoint, text?: string): CanvasObject | undefined {
  const id = crypto.randomUUID()
  const x = limit(point.x), y = limit(point.y)
  const style = { textColor: defaults.textColor, fontSize: 15, textAlign: 'left' as const }
  const outline = { fill: '#fffefa', stroke: '#aaa6b4', strokeWidth: 1 }
  switch (tool) {
    case 'sticky': return { ...style, id, type: tool, x, y, w: 220, h: 160, text: text ?? '', fill: defaults.fill, stroke: '#e5d7a8', strokeWidth: 1 }
    case 'rectangle':
    case 'ellipse': return { ...style, ...outline, id, type: tool, x, y, w: 180, h: 120, text: text ?? '' }
    case 'text': return { ...style, id, type: tool, x, y, w: 240, h: 64, text: text ?? 'Text', fontSize: 20 }
    case 'frame': return { ...style, ...outline, id, type: tool, x, y, w: 480, h: 320, text: text ?? 'Frame' }
  }
}
