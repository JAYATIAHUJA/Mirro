import * as Y from 'yjs'

const types = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame']
const styles = ['fill', 'stroke', 'strokeWidth', 'textColor', 'fontSize', 'textAlign', 'arrowHead', 'strokeStyle', 'shape', 'routing']
const shapeKinds = ['rectangle', 'rounded', 'pill', 'diamond', 'triangle', 'hexagon', 'parallelogram', 'cylinder', 'document', 'star', 'arrow', 'speech']
const boxes = ['x', 'y', 'w', 'h']
const bounded = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
const validId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
const exact = (value: Record<string, unknown>, names: string[]) =>
  Object.keys(value).length === names.length && names.every(key => Object.hasOwn(value, key))

export class CanvasError extends Error {
  statusCode: number
  constructor(statusCode: number) {
    super('Canvas request failed')
    this.statusCode = statusCode
  }
}

function endpoint(value: unknown) {
  if (!isRecord(value)) return false
  if (value.kind === 'free') return exact(value, ['kind', 'x', 'y']) && bounded(value.x) && bounded(value.y)
  if (value.kind !== 'bound' || !exact(value, ['kind', 'targetId', 'anchor']) || !validId(value.targetId)) return false
  const anchor = value.anchor
  return isRecord(anchor) && exact(anchor, ['u', 'v']) &&
    [anchor.u, anchor.v].every(n => bounded(n) && n >= 0 && n <= 1)
}

function validate(value: unknown): asserts value is Record<string, unknown> & { type: string; text: string } {
  if (!isRecord(value) || typeof value.type !== 'string' || !types.includes(value.type)
    || typeof value.text !== 'string' || value.text.length > 20_000) throw new CanvasError(400)
  const connector = value.type === 'connector'
  const geometry = connector ? ['start', 'end'] : boxes
  const keys = new Set(['type', 'text', 'z', ...geometry, ...styles, ...(value.type === 'frame' ? [] : ['frameId'])])
  if (Object.keys(value).some(key => !keys.has(key))) throw new CanvasError(400)
  if (connector ? !endpoint(value.start) || !endpoint(value.end)
    : !boxes.every(key => bounded(value[key])) || Number(value.w) <= 0 || Number(value.h) <= 0) throw new CanvasError(400)
  if (value.frameId !== undefined && !validId(value.frameId)) throw new CanvasError(400)
  // Optional stacking order; objects without it sit below ordered ones and tie-break by id.
  if (value.z !== undefined && !bounded(value.z)) throw new CanvasError(400)
  for (const key of styles) {
    if (!Object.hasOwn(value, key)) continue
    const item = value[key]
    const valid = key === 'strokeWidth' || key === 'fontSize' ? bounded(item) && item >= 0 && item <= 512
      : key === 'textAlign' ? typeof item === 'string' && ['left', 'center', 'right'].includes(item)
      : key === 'arrowHead' ? typeof item === 'string' && ['none', 'end'].includes(item)
      : key === 'strokeStyle' ? typeof item === 'string' && ['solid', 'dashed', 'dotted'].includes(item)
      : key === 'shape' ? value.type === 'rect' && typeof item === 'string' && shapeKinds.includes(item)
      : key === 'routing' ? connector && typeof item === 'string' && ['straight', 'elbow', 'curved'].includes(item)
      : typeof item === 'string' && /^#[\da-f]{6}$/i.test(item)
    if (!valid) throw new CanvasError(400)
  }
}

export const objectsOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('objects')
type Projected = Record<string, unknown> & { id: string; type: string; text: string }

export function project(doc: Y.Doc): Projected[] {
  const objects = objectsOf(doc)
  // Yjs can decode list entries into a map root when the peer declares a different type.
  if (doc.share.size !== 1 || objects._length || objects.size > 10_000 || doc.store.pendingStructs || doc.store.pendingDs) throw new CanvasError(400)
  return [...objects.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, item]) => {
    if (!validId(id) || !(item instanceof Y.Map) || !(item.get('text') instanceof Y.Text)) throw new CanvasError(400)
    const raw = Object.fromEntries(item.entries())
    const text = item.get('text') as Y.Text
    if (text.toDelta().some((op: { insert?: unknown; attributes?: unknown }) => typeof op.insert !== 'string' || op.attributes)) throw new CanvasError(400)
    const value = { ...raw, text: text.toString() }
    validate(value)
    return { ...value, id }
  })
}

export function createObject(doc: Y.Doc, id: string, input: unknown) {
  validate(input)
  const { text, ...fields } = input
  const record = new Y.Map(Object.entries(fields))
  record.set('text', new Y.Text(text))
  objectsOf(doc).set(id, record)
}

export function patchObject(doc: Y.Doc, id: string, input: unknown) {
  const record = objectsOf(doc).get(id)
  if (!record) throw new CanvasError(404)
  if (!isRecord(input) || !Object.keys(input).length || Object.hasOwn(input, 'type')) throw new CanvasError(400)
  validate({ ...record.toJSON(), ...input })
  doc.transact(() => {
    for (const [key, value] of Object.entries(input)) {
      if (key !== 'text') {
        record.set(key, value)
        continue
      }
      const text = record.get('text') as Y.Text
      const previous = text.toString()
      const next = value as string
      if (previous === next) continue
      // Use code points to avoid splitting a surrogate pair, then convert to Y.Text offsets.
      const a = [...previous]
      const b = [...next]
      let start = 0
      while (start < a.length && start < b.length && a[start] === b[start]) start++
      let end = 0
      while (a.length - end > start && b.length - end > start && a[a.length - end - 1] === b[b.length - end - 1]) end++
      const offset = a.slice(0, start).join('').length
      const removed = a.slice(start, a.length - end).join('').length
      const inserted = b.slice(start, b.length - end).join('')
      if (removed) text.delete(offset, removed)
      if (inserted) text.insert(offset, inserted)
    }
  })
}

type Point = { x: number; y: number }

function point(value: unknown, byId: ReadonlyMap<string, Projected>): Point {
  const end = value as { kind: 'free'; x: number; y: number } |
    { kind: 'bound'; targetId: string; anchor: { u: number; v: number } }
  if (end.kind === 'free') return { x: end.x, y: end.y }
  const target = byId.get(end.targetId)
  return target && target.type !== 'connector'
    ? { x: Number(target.x) + Number(target.w) * end.anchor.u, y: Number(target.y) + Number(target.h) * end.anchor.v }
    : { x: 0, y: 0 }
}

function connectorBox(a: Point, b: Point) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
}

export function projectApi(doc: Y.Doc) {
  const objects = project(doc)
  const byId = new Map(objects.map(object => [object.id, object]))
  return objects.map(object => object.type === 'connector'
    ? { ...object, ...connectorBox(point(object.start, byId), point(object.end, byId)) }
    : object)
}

function readConnectorGeometry(input: Record<string, unknown>, fallback?: ReturnType<typeof connectorBox>) {
  if ('start' in input || 'end' in input) throw new CanvasError(400)
  const values = boxes.map(key => Object.hasOwn(input, key) ? input[key] : fallback?.[key as keyof typeof fallback])
  if (!values.every(bounded) || values[2] < 0 || values[3] < 0) throw new CanvasError(400)
  const [x, y, w, h] = values
  const extras = Object.fromEntries(Object.entries(input).filter(([key]) => !boxes.includes(key)))
  return { x, y, w, h, extras }
}

const free = (x: number, y: number) => ({ kind: 'free', x, y })

export function createApiObject(doc: Y.Doc, id: string, input: unknown) {
  if (!isRecord(input) || input.type !== 'connector' || !boxes.some(key => Object.hasOwn(input, key))) {
    return createObject(doc, id, input)
  }
  const { x, y, w, h, extras } = readConnectorGeometry(input)
  createObject(doc, id, { ...extras, start: free(x, y), end: free(x + w, y + h) })
}

export function patchApiObject(doc: Y.Doc, id: string, input: unknown) {
  const record = objectsOf(doc).get(id)
  if (!record || record.get('type') !== 'connector' || !isRecord(input) || !boxes.some(key => Object.hasOwn(input, key))) {
    return patchObject(doc, id, input)
  }
  const objects = project(doc)
  const byId = new Map(objects.map(object => [object.id, object]))
  const a = point(record.get('start'), byId), b = point(record.get('end'), byId)
  const { x, y, w, h, extras } = readConnectorGeometry(input, connectorBox(a, b))
  // Geometry replacement keeps the direction of the existing connector.
  const rightToLeft = a.x > b.x, bottomToTop = a.y > b.y
  patchObject(doc, id, { ...extras, start: free(rightToLeft ? x + w : x, bottomToTop ? y + h : y),
    end: free(rightToLeft ? x : x + w, bottomToTop ? y : y + h) })
}
