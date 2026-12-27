import type { Tool } from './BoardToolbar'
import type { Bounds, WorldPoint } from './geometry'
import { MIN_OBJECT_SIZE, type BoxObject, type ShapeKind, type StrokeStyle } from './model'

export const SHAPE_KINDS: readonly { kind: ShapeKind; label: string }[] = [
  { kind: 'rectangle', label: 'Rectangle' },
  { kind: 'rounded', label: 'Rounded rectangle' },
  { kind: 'pill', label: 'Pill' },
  { kind: 'diamond', label: 'Diamond' },
  { kind: 'triangle', label: 'Triangle' },
  { kind: 'hexagon', label: 'Hexagon' },
  { kind: 'parallelogram', label: 'Parallelogram' },
  { kind: 'cylinder', label: 'Cylinder' },
  { kind: 'document', label: 'Document' },
  { kind: 'star', label: 'Star' },
  { kind: 'arrow', label: 'Block arrow' },
  { kind: 'speech', label: 'Speech bubble' },
]

export const STROKE_STYLES: readonly { style: StrokeStyle; label: string }[] = [
  { style: 'solid', label: 'Solid' },
  { style: 'dashed', label: 'Dashed' },
  { style: 'dotted', label: 'Dotted' },
]

export const isShapeKind = (value: unknown): value is ShapeKind => SHAPE_KINDS.some(item => item.kind === value)
export const isStrokeStyle = (value: unknown): value is StrokeStyle => STROKE_STYLES.some(item => item.style === value)
export const shapeLabel = (kind: ShapeKind | undefined) => SHAPE_KINDS.find(item => item.kind === kind)?.label ?? 'Rectangle'

/** Shapes Konva can draw as a plain rectangle, which is cheaper than a path on large boards. */
export const isRectLike = (kind: ShapeKind | undefined) => !kind || kind === 'rectangle' || kind === 'rounded' || kind === 'pill'

export function cornerRadius(kind: ShapeKind | undefined, w: number, h: number) {
  if (kind === 'pill') return Math.min(w, h) / 2
  if (kind === 'rounded') return Math.min(16, w / 4, h / 4)
  return 0
}

const r = (value: number) => Math.round(value * 100) / 100
const polygon = (points: readonly (readonly [number, number])[]) =>
  `M${points.map(([x, y]) => `${r(x)} ${r(y)}`).join('L')}Z`

function starPoints(w: number, h: number) {
  const raw = Array.from({ length: 10 }, (_, i) => {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5
    const radius = i % 2 ? 0.45 : 1
    return [0.5 + 0.5 * radius * Math.cos(angle), 0.5 + 0.5 * radius * Math.sin(angle)] as const
  })
  const top = Math.min(...raw.map(([, y]) => y)), bottom = Math.max(...raw.map(([, y]) => y))
  return raw.map(([x, y]) => [x * w, ((y - top) / (bottom - top)) * h] as const)
}

/** SVG path data for a shape filling a w × h box at the origin. Shared by the canvas, export and previews. */
export function shapePath(kind: ShapeKind | undefined, w: number, h: number): string {
  switch (kind) {
    case 'rounded':
    case 'pill': {
      const c = r(cornerRadius(kind, w, h))
      return `M${c} 0H${r(w - c)}A${c} ${c} 0 0 1 ${r(w)} ${c}V${r(h - c)}A${c} ${c} 0 0 1 ${r(w - c)} ${r(h)}` +
        `H${c}A${c} ${c} 0 0 1 0 ${r(h - c)}V${c}A${c} ${c} 0 0 1 ${c} 0Z`
    }
    case 'diamond': return polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]])
    case 'triangle': return polygon([[w / 2, 0], [w, h], [0, h]])
    case 'hexagon': {
      const d = Math.min(w * 0.25, h * 0.5)
      return polygon([[d, 0], [w - d, 0], [w, h / 2], [w - d, h], [d, h], [0, h / 2]])
    }
    case 'parallelogram': {
      const s = Math.min(w * 0.25, h * 0.6)
      return polygon([[s, 0], [w, 0], [w - s, h], [0, h]])
    }
    case 'cylinder': {
      const rx = r(w / 2), ry = r(cylinderLid(w, h))
      return `M0 ${ry}A${rx} ${ry} 0 0 1 ${r(w)} ${ry}V${r(h - ry)}A${rx} ${ry} 0 0 1 0 ${r(h - ry)}Z` +
        `M0 ${ry}A${rx} ${ry} 0 0 0 ${r(w)} ${ry}`
    }
    case 'document': {
      const wave = Math.min(h * 0.12, 16)
      return `M0 0H${r(w)}V${r(h - wave)}C${r(w * 0.75)} ${r(h - wave * 2.6)} ${r(w * 0.25)} ${r(h + wave * 0.6)} 0 ${r(h - wave)}Z`
    }
    case 'star': return polygon(starPoints(w, h))
    case 'arrow': {
      const head = Math.min(w * 0.4, h)
      return polygon([[0, h * 0.25], [w - head, h * 0.25], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h * 0.75], [0, h * 0.75]])
    }
    case 'speech': {
      const body = h * 0.78
      return polygon([[0, 0], [w, 0], [w, body], [w * 0.42, body], [w * 0.2, h], [w * 0.24, body], [0, body]])
    }
    default: return polygon([[0, 0], [w, 0], [w, h], [0, h]])
  }
}

const cylinderLid = (w: number, h: number) => Math.min(h / 4, Math.max(6, w * 0.12))

const PAD = 14

/** Where a shape's label sits, relative to the box, so text stays inside slanted or curved outlines. */
export function shapeTextArea(kind: ShapeKind | undefined, w: number, h: number): Bounds {
  const area = (x: number, y: number, aw: number, ah: number, pad = 6): Bounds =>
    ({ x: x + pad, y: y + pad, w: Math.max(1, aw - pad * 2), h: Math.max(1, ah - pad * 2) })
  switch (kind) {
    case 'pill': { const inset = Math.min(w, h) / 3; return area(inset, 0, w - inset * 2, h, 8) }
    case 'diamond': return area(w * 0.2, h * 0.22, w * 0.6, h * 0.56)
    case 'triangle': return area(w * 0.24, h * 0.42, w * 0.52, h * 0.56)
    case 'hexagon': { const d = Math.min(w * 0.25, h * 0.5); return area(d * 0.6, 0, w - d * 1.2, h, 8) }
    case 'parallelogram': { const s = Math.min(w * 0.25, h * 0.6); return area(s * 0.8, 0, w - s * 1.6, h, 8) }
    case 'cylinder': { const lid = cylinderLid(w, h); return area(0, lid * 2, w, h - lid * 3, 8) }
    case 'document': return area(0, 0, w, h * 0.86, PAD)
    case 'star': return area(w * 0.3, h * 0.36, w * 0.4, h * 0.42, 2)
    case 'arrow': { const head = Math.min(w * 0.4, h); return area(0, h * 0.25, w - head * 0.5, h * 0.5, 6) }
    case 'speech': return area(0, 0, w, h * 0.78, PAD)
    default: return area(0, 0, w, h, PAD)
  }
}

/** Text placement inside any box object, relative to its top-left corner. */
export function objectTextArea(object: BoxObject): Bounds {
  if (object.type === 'rectangle') return shapeTextArea(object.shape, object.w, object.h)
  const inset = object.type === 'frame' ? 12 : PAD
  return { x: inset, y: inset, w: Math.max(1, object.w - inset * 2), h: Math.max(1, object.h - inset * 2) }
}

/** Konva/SVG dash pattern for a stroke style, scaled to the stroke width. */
export function dashPattern(style: StrokeStyle | undefined, width: number): number[] | undefined {
  const w = Math.max(1, width)
  if (style === 'dashed') return [w * 4 + 4, w * 2 + 4]
  if (style === 'dotted') return [0.001, w * 2 + 3]
  return undefined
}

export type BoxTool = 'sticky' | 'rectangle' | 'ellipse' | 'text' | 'frame'
export const isBoxTool = (tool: Tool): tool is BoxTool =>
  tool === 'sticky' || tool === 'rectangle' || tool === 'ellipse' || tool === 'text' || tool === 'frame'

export function defaultBoxSize(tool: BoxTool, shape?: ShapeKind): { w: number; h: number } {
  switch (tool) {
    case 'sticky': return { w: 220, h: 160 }
    case 'text': return { w: 240, h: 64 }
    case 'frame': return { w: 480, h: 320 }
    case 'ellipse': return { w: 180, h: 120 }
    case 'rectangle':
      switch (shape) {
        case 'pill': return { w: 180, h: 72 }
        case 'diamond': return { w: 180, h: 140 }
        case 'triangle': return { w: 160, h: 140 }
        case 'star': return { w: 150, h: 144 }
        case 'cylinder': return { w: 140, h: 160 }
        case 'arrow': return { w: 180, h: 100 }
        case 'speech': return { w: 200, h: 150 }
        default: return { w: 180, h: 120 }
      }
  }
}

/** Stickies and text have a natural size, so a click places them; shapes and frames must be drawn. */
export const placesOnClick = (tool: BoxTool) => tool === 'sticky' || tool === 'text'

/** A click drops the tool's default size centred on the pointer; text starts at the pointer like a caret. */
export function clickBounds(tool: BoxTool, point: WorldPoint, shape?: ShapeKind): Bounds {
  const { w, h } = defaultBoxSize(tool, shape)
  return tool === 'text' ? { x: point.x, y: point.y - h / 2, w, h } : { x: point.x - w / 2, y: point.y - h / 2, w, h }
}

/** Bounds drawn by dragging: Shift keeps equal sides, Alt grows from the starting point as the centre. */
export function dragBounds(start: WorldPoint, end: WorldPoint, options: { square?: boolean; fromCenter?: boolean } = {}): Bounds {
  let dx = end.x - start.x, dy = end.y - start.y
  if (options.square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    dx = (dx < 0 ? -1 : 1) * side
    dy = (dy < 0 ? -1 : 1) * side
  }
  const w = Math.max(MIN_OBJECT_SIZE, Math.abs(dx) * (options.fromCenter ? 2 : 1))
  const h = Math.max(MIN_OBJECT_SIZE, Math.abs(dy) * (options.fromCenter ? 2 : 1))
  if (options.fromCenter) return { x: start.x - w / 2, y: start.y - h / 2, w, h }
  return { x: dx < 0 ? start.x - w : start.x, y: dy < 0 ? start.y - h : start.y, w, h }
}

const limit = (n: number) => Math.max(-1e7, Math.min(1e7, n))

export const NEW_SHAPE_STYLE = { fill: '#fffefa', stroke: '#aaa6b4', strokeWidth: 1 } as const
export const STICKY_FILL = '#f6e8b6'

/** Creates a box at a top-left point, at the tool's default size unless a size is given. */
export function makeBox(tool: Tool, point: WorldPoint, text?: string, options: { w?: number; h?: number; shape?: ShapeKind } = {}): BoxObject | undefined {
  if (!isBoxTool(tool)) return undefined
  const id = crypto.randomUUID()
  const size = defaultBoxSize(tool, options.shape)
  const x = limit(point.x), y = limit(point.y)
  const w = Math.max(MIN_OBJECT_SIZE, options.w ?? size.w), h = Math.max(MIN_OBJECT_SIZE, options.h ?? size.h)
  const style = { textColor: '#28272e', fontSize: 15, textAlign: 'left' as const }
  switch (tool) {
    case 'sticky': return { ...style, id, type: tool, x, y, w, h, text: text ?? '', fill: STICKY_FILL, stroke: '#e5d7a8', strokeWidth: 1 }
    case 'rectangle': return {
      ...style, ...NEW_SHAPE_STYLE, id, type: tool, x, y, w, h, text: text ?? '', textAlign: 'center',
      ...(options.shape && options.shape !== 'rectangle' ? { shape: options.shape } : {}),
    }
    case 'ellipse': return { ...style, ...NEW_SHAPE_STYLE, id, type: tool, x, y, w, h, text: text ?? '', textAlign: 'center' }
    case 'text': return { ...style, id, type: tool, x, y, w, h, text: text ?? 'Text', fontSize: 20 }
    case 'frame': return { ...style, ...NEW_SHAPE_STYLE, id, type: tool, x, y, w, h, text: text ?? 'Frame' }
  }
}
