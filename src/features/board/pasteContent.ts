import { cloneClipboard, type BoardClipboard } from './boardOperations'
import { getObjectBounds, type Bounds, type WorldPoint } from './geometry'
import { isBoxObject, type BoardState, type CanvasObject, type ConnectorEndpoint } from './model'
import { isShapeKind, isStrokeStyle } from './shapes'
import { isConnectorRouting } from './connectorRoute'

export const MIRRO_CLIPBOARD_TYPE = 'application/x-mirro+json'
export const MAX_PASTED_NOTES = 60
const STICKY_W = 220
const STICKY_MIN_H = 160
const GAP = 24

export function serializeClipboard(clipboard: BoardClipboard): string {
  return JSON.stringify({ mirro: 1, objects: clipboard.objects, connectorPoints: [...clipboard.connectorPoints] })
}

export function parseClipboard(raw: string | null | undefined): BoardClipboard | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as { mirro?: number; objects?: unknown; connectorPoints?: unknown }
    if (value.mirro !== 1 || !Array.isArray(value.objects) || !Array.isArray(value.connectorPoints)) return null
    const objects = value.objects.slice(0, 2000).map(sanitize).filter((item): item is CanvasObject => !!item)
    if (!objects.length) return null
    return { objects, connectorPoints: new Map(value.connectorPoints as [string, [WorldPoint, WorldPoint]][]), pasteCount: 0 }
  } catch {
    return null
  }
}

const boxTypes = ['sticky', 'rectangle', 'ellipse', 'text', 'frame']
const styleKeys = ['fill', 'stroke', 'strokeWidth', 'textColor', 'fontSize', 'textAlign', 'arrowHead'] as const
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7
const validEnd = (end: unknown): end is ConnectorEndpoint => {
  const value = end as ConnectorEndpoint | null
  if (!value || typeof value !== 'object') return false
  if (value.kind === 'free') return finite(value.x) && finite(value.y)
  return value.kind === 'bound' && typeof value.targetId === 'string' && finite(value.anchor?.u) && finite(value.anchor?.v)
}

// Clipboard JSON can come from another tab or app; keep only the fields the board schema accepts.
function sanitize(raw: unknown): CanvasObject | null {
  const item = raw as Record<string, unknown> | null
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.text !== 'string') return null
  const style = Object.fromEntries(styleKeys.filter(key => {
    const value = item[key]
    if (key === 'strokeWidth' || key === 'fontSize') return finite(value) && value >= 0 && value <= 512
    if (key === 'textAlign') return ['left', 'center', 'right'].includes(value as string)
    if (key === 'arrowHead') return ['none', 'end'].includes(value as string)
    return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
  }).map(key => [key, item[key]]))
  const frameId = typeof item.frameId === 'string' ? { frameId: item.frameId } : {}
  const strokeStyle = isStrokeStyle(item.strokeStyle) ? { strokeStyle: item.strokeStyle } : {}
  const shape = item.type === 'rectangle' && isShapeKind(item.shape) ? { shape: item.shape } : {}
  const base = { id: item.id, text: item.text.slice(0, 20_000), ...style, ...strokeStyle, ...shape }
  if (item.type === 'connector') {
    if (!validEnd(item.start) || !validEnd(item.end)) return null
    const routing = isConnectorRouting(item.routing) ? { routing: item.routing } : {}
    return { stroke: '#5953c8', strokeWidth: 2, arrowHead: 'none', ...base, ...frameId, ...routing, type: 'connector', start: item.start, end: item.end } as CanvasObject
  }
  if (!boxTypes.includes(item.type as string) || ![item.x, item.y, item.w, item.h].every(finite) || !(Number(item.w) > 0) || !(Number(item.h) > 0)) return null
  return {
    fill: '#fffefa', stroke: '#aaa6b4', strokeWidth: 1, textColor: '#28272e', fontSize: 15, textAlign: 'left',
    ...base, ...(item.type === 'frame' ? {} : frameId), type: item.type, x: item.x, y: item.y, w: item.w, h: item.h,
  } as CanvasObject
}

/** Plain text that other apps receive when a selection is copied. */
export function clipboardText(objects: CanvasObject[]): string {
  return objects.map(object => object.text.trim()).filter(Boolean).join('\n')
}

export function boundsOf(objects: CanvasObject[], all: CanvasObject[]): Bounds | null {
  if (!objects.length) return null
  const list = objects.map(object => {
    if (isBoxObject(object) || all.some(item => item.id === object.id)) return getObjectBounds(object, all)
    const points = [object.start, object.end].filter((end): end is Extract<ConnectorEndpoint, { kind: 'free' }> => end.kind === 'free')
    const xs = points.map(point => point.x), ys = points.map(point => point.y)
    return xs.length ? { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } : null
  }).filter((item): item is Bounds => !!item)
  if (!list.length) return null
  const x = Math.min(...list.map(item => item.x)), y = Math.min(...list.map(item => item.y))
  return { x, y, w: Math.max(...list.map(item => item.x + item.w)) - x, h: Math.max(...list.map(item => item.y + item.h)) - y }
}

export function translateObjects(objects: CanvasObject[], dx: number, dy: number): CanvasObject[] {
  const move = (end: ConnectorEndpoint): ConnectorEndpoint => end.kind === 'free' ? { ...end, x: end.x + dx, y: end.y + dy } : end
  return objects.map(object => isBoxObject(object)
    ? { ...object, x: object.x + dx, y: object.y + dy }
    : { ...object, start: move(object.start), end: move(object.end) })
}

/**
 * Pastes copied board objects at their original size, centred on `point`.
 * Without a point the copies cascade 24 px from the originals, like Ctrl/⌘ D.
 */
export function pasteClipboard(board: BoardState, clipboard: BoardClipboard, point?: WorldPoint): CanvasObject[] {
  if (!point) return cloneClipboard(board, clipboard, GAP * (clipboard.pasteCount + 1))
  const clones = cloneClipboard(board, clipboard, 0)
  const bounds = boundsOf(clones, [...board.objects, ...clones])
  if (!bounds) return clones
  return translateObjects(clones, Math.round(point.x - bounds.x - bounds.w / 2), Math.round(point.y - bounds.y - bounds.h / 2))
}

const bullet = /^\s*(?:[-*•▪◦–]\s+|\d{1,3}[.)]\s+|\[[ xX]\]\s+)/

/** Splits pasted text into the items a list paste should create, FigJam-style. */
export function pastedItems(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(bullet, '').trim()).filter(Boolean)
  return lines.slice(0, MAX_PASTED_NOTES).map(line => line.slice(0, 20_000))
}

export function estimateTextHeight(text: string, width: number, fontSize: number): number {
  const perLine = Math.max(1, Math.floor(width / (fontSize * 0.55)))
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0)
  return Math.ceil(lines * fontSize * 1.4)
}

type MakeBox = (tool: 'sticky' | 'text', point: WorldPoint, text: string) => CanvasObject | undefined

/**
 * One line becomes a text box sized to its content; several lines become a grid
 * of sticky notes (one per line) that grow to fit, centred on `point`.
 */
export function objectsFromText(text: string, point: WorldPoint, make: MakeBox, stickyFill?: string): CanvasObject[] {
  const items = pastedItems(text)
  if (!items.length) return []
  if (items.length === 1) {
    const value = text.trim().slice(0, 20_000)
    const longest = Math.max(...value.split('\n').map(line => line.length))
    const w = Math.round(Math.max(80, Math.min(560, longest * 20 * 0.55 + 16)))
    const h = Math.max(32, estimateTextHeight(value, w, 20))
    const object = make('text', { x: point.x - w / 2, y: point.y - h / 2 }, value)
    return object && object.type === 'text' ? [{ ...object, w, h }] : []
  }
  const columns = Math.ceil(Math.sqrt(items.length))
  const rows = Math.ceil(items.length / columns)
  const heights = items.map(item => Math.max(STICKY_MIN_H, estimateTextHeight(item, STICKY_W - 28, 15) + 28))
  const rowHeights = Array.from({ length: rows }, (_, row) => Math.max(...heights.slice(row * columns, row * columns + columns)))
  const totalW = columns * STICKY_W + (columns - 1) * GAP
  const totalH = rowHeights.reduce((sum, h) => sum + h, 0) + (rows - 1) * GAP
  return items.flatMap((item, index) => {
    const row = Math.floor(index / columns), column = index % columns
    const x = Math.round(point.x - totalW / 2 + column * (STICKY_W + GAP))
    const y = Math.round(point.y - totalH / 2 + rowHeights.slice(0, row).reduce((sum, h) => sum + h + GAP, 0))
    const note = make('sticky', { x, y }, item)
    return note && note.type === 'sticky' ? [{ ...note, h: heights[index]!, ...(stickyFill ? { fill: stickyFill } : {}) }] : []
  })
}
