import type { Bounds } from './geometry'
import { isBoxObject, type BoxObject, type CanvasObject, type ConnectorObject } from './model'

export type Side = 'top' | 'right' | 'bottom' | 'left'
export const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left']
export const SIDE_ANCHORS: Record<Side, { u: number; v: number }> = {
  top: { u: 0.5, v: 0 }, right: { u: 1, v: 0.5 }, bottom: { u: 0.5, v: 1 }, left: { u: 0, v: 0.5 },
}
const OPPOSITE: Record<Side, Side> = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' }
const DIRECTION: Record<Side, readonly [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }

/** Objects that get the quick-connect handles. */
export const canQuickConnect = (object: CanvasObject): object is BoxObject =>
  object.type === 'sticky' || object.type === 'rectangle' || object.type === 'ellipse'

const overlaps = (a: Bounds, b: Bounds, margin: number) =>
  a.x < b.x + b.w + margin && b.x < a.x + a.w + margin && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin

/**
 * Miro-style "+" handle: a blank copy of the source on one side, joined by an arrow.
 * When that spot is taken the copy slides sideways until it finds room.
 */
export function connectedCopy(source: BoxObject, side: Side, objects: readonly CanvasObject[], gap = 72): [BoxObject, ConnectorObject] {
  const { frameId: _frame, z: _z, ...style } = source
  const [dx, dy] = DIRECTION[side]
  const obstacles = objects.filter((item): item is BoxObject => isBoxObject(item) && item.type !== 'frame' && item.id !== source.id)
  let x = source.x + dx * (source.w + gap)
  let y = source.y + dy * (source.h + gap)
  for (let attempt = 0; attempt < 12 && obstacles.some(item => overlaps(item, { x, y, w: source.w, h: source.h }, 8)); attempt++) {
    if (dx) y += source.h + gap / 2
    else x += source.w + gap / 2
  }
  const copy = { ...style, id: crypto.randomUUID(), text: '', x, y } as BoxObject
  const connector: ConnectorObject = {
    id: crypto.randomUUID(), type: 'connector', text: '', stroke: '#5953c8', strokeWidth: 2, arrowHead: 'end', routing: 'elbow',
    start: { kind: 'bound', targetId: source.id, anchor: SIDE_ANCHORS[side] },
    end: { kind: 'bound', targetId: copy.id, anchor: SIDE_ANCHORS[OPPOSITE[side]] },
  }
  return [copy, connector]
}

export type ArrangeCommand =
  | 'align-left' | 'align-center' | 'align-right' | 'align-top' | 'align-middle' | 'align-bottom'
  | 'distribute-horizontal' | 'distribute-vertical' | 'tidy'

export const ARRANGE_COMMANDS: readonly { command: ArrangeCommand; label: string }[] = [
  { command: 'align-left', label: 'Align left' },
  { command: 'align-center', label: 'Align horizontal centres' },
  { command: 'align-right', label: 'Align right' },
  { command: 'align-top', label: 'Align top' },
  { command: 'align-middle', label: 'Align vertical centres' },
  { command: 'align-bottom', label: 'Align bottom' },
  { command: 'distribute-horizontal', label: 'Distribute horizontally' },
  { command: 'distribute-vertical', label: 'Distribute vertically' },
  { command: 'tidy', label: 'Tidy up into a grid' },
]

/** Boxes an arrange command moves; children ride along with a selected frame instead of moving twice. */
export function arrangeable(objects: readonly CanvasObject[]): BoxObject[] {
  const boxes = objects.filter(isBoxObject)
  const frames = new Set(boxes.filter(item => item.type === 'frame').map(item => item.id))
  return boxes.filter(item => item.type === 'frame' || !item.frameId || !frames.has(item.frameId))
}

export function arrangeMoves(objects: readonly CanvasObject[], command: ArrangeCommand, gap = 24): { id: string; dx: number; dy: number }[] {
  const boxes = arrangeable(objects)
  if (boxes.length < 2) return []
  const left = Math.min(...boxes.map(b => b.x)), top = Math.min(...boxes.map(b => b.y))
  const right = Math.max(...boxes.map(b => b.x + b.w)), bottom = Math.max(...boxes.map(b => b.y + b.h))
  const target = new Map<string, { x: number; y: number }>()
  const set = (box: BoxObject, x = box.x, y = box.y) => target.set(box.id, { x, y })
  switch (command) {
    case 'align-left': boxes.forEach(b => set(b, left)); break
    case 'align-center': boxes.forEach(b => set(b, (left + right) / 2 - b.w / 2)); break
    case 'align-right': boxes.forEach(b => set(b, right - b.w)); break
    case 'align-top': boxes.forEach(b => set(b, b.x, top)); break
    case 'align-middle': boxes.forEach(b => set(b, b.x, (top + bottom) / 2 - b.h / 2)); break
    case 'align-bottom': boxes.forEach(b => set(b, b.x, bottom - b.h)); break
    case 'distribute-horizontal':
    case 'distribute-vertical': {
      const horizontal = command === 'distribute-horizontal'
      const sorted = [...boxes].sort((a, b) => horizontal ? a.x - b.x : a.y - b.y)
      const span = horizontal ? right - left : bottom - top
      const used = sorted.reduce((sum, b) => sum + (horizontal ? b.w : b.h), 0)
      const space = (span - used) / (sorted.length - 1)
      let cursor = horizontal ? left : top
      for (const box of sorted) {
        if (horizontal) set(box, cursor)
        else set(box, box.x, cursor)
        cursor += (horizontal ? box.w : box.h) + space
      }
      break
    }
    case 'tidy': {
      const sorted = [...boxes].sort((a, b) => Math.abs(a.y - b.y) > Math.min(a.h, b.h) / 2 ? a.y - b.y : a.x - b.x)
      const columns = Math.ceil(Math.sqrt(sorted.length))
      const cellW = Math.max(...sorted.map(b => b.w)) + gap, cellH = Math.max(...sorted.map(b => b.h)) + gap
      sorted.forEach((box, index) => set(box, left + (index % columns) * cellW, top + Math.floor(index / columns) * cellH))
      break
    }
  }
  return boxes.flatMap(box => {
    const next = target.get(box.id)!
    const dx = Math.round((next.x - box.x) * 100) / 100, dy = Math.round((next.y - box.y) * 100) / 100
    return dx || dy ? [{ id: box.id, dx, dy }] : []
  })
}

export interface SnapTarget { value: number; from: number; to: number }
export interface SnapTargets { x: SnapTarget[]; y: SnapTarget[] }
export interface SnapGuide { axis: 'x' | 'y'; at: number; from: number; to: number }

/** Edges and centres of nearby objects that a dragged selection can line up with. */
export function snapTargets(objects: Iterable<Bounds>): SnapTargets {
  const x: SnapTarget[] = [], y: SnapTarget[] = []
  for (const b of objects) {
    for (const value of [b.x, b.x + b.w / 2, b.x + b.w]) x.push({ value, from: b.y, to: b.y + b.h })
    for (const value of [b.y, b.y + b.h / 2, b.y + b.h]) y.push({ value, from: b.x, to: b.x + b.w })
  }
  return { x, y }
}

function snapAxis(edges: number[], targets: SnapTarget[], threshold: number) {
  let best: number | null = null
  for (const edge of edges) for (const target of targets) {
    const delta = target.value - edge
    if (Math.abs(delta) <= threshold && (best === null || Math.abs(delta) < Math.abs(best))) best = delta
  }
  return best
}

/** Adjusts a drag so the moving bounds' edges or centre line up with a target within the threshold. */
export function snapMove(moving: Bounds, dx: number, dy: number, targets: SnapTargets, threshold: number) {
  const xs = (offset: number) => [moving.x + offset, moving.x + offset + moving.w / 2, moving.x + offset + moving.w]
  const ys = (offset: number) => [moving.y + offset, moving.y + offset + moving.h / 2, moving.y + offset + moving.h]
  const sx = snapAxis(xs(dx), targets.x, threshold)
  const sy = snapAxis(ys(dy), targets.y, threshold)
  const nextDx = dx + (sx ?? 0), nextDy = dy + (sy ?? 0)
  const guides: SnapGuide[] = []
  const top = moving.y + nextDy, bottom = top + moving.h, leftEdge = moving.x + nextDx, rightEdge = leftEdge + moving.w
  if (sx !== null) for (const edge of xs(nextDx)) {
    const hits = targets.x.filter(target => Math.abs(target.value - edge) < 0.01)
    if (hits.length) guides.push({ axis: 'x', at: edge, from: Math.min(top, ...hits.map(h => h.from)), to: Math.max(bottom, ...hits.map(h => h.to)) })
  }
  if (sy !== null) for (const edge of ys(nextDy)) {
    const hits = targets.y.filter(target => Math.abs(target.value - edge) < 0.01)
    if (hits.length) guides.push({ axis: 'y', at: edge, from: Math.min(leftEdge, ...hits.map(h => h.from)), to: Math.max(rightEdge, ...hits.map(h => h.to)) })
  }
  return { dx: nextDx, dy: nextDy, guides }
}
