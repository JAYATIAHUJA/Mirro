import type { WorldPoint } from './geometry'
import type { BoxObject, ConnectorEndpoint, ConnectorRouting } from './model'

/** Unit vector pointing away from the shape an endpoint is attached to; null for free endpoints. */
export type Heading = WorldPoint | null

export interface ConnectorRoute {
  /** SVG path data, usable by Konva `Path` and exported SVG alike. */
  d: string
  mid: WorldPoint
  tip: WorldPoint
  /** Direction of travel at the tip, in degrees. */
  angle: number
}

const STUB = 24
const CORNER = 12

export const CONNECTOR_ROUTINGS: readonly { routing: ConnectorRouting; label: string }[] = [
  { routing: 'straight', label: 'Straight' },
  { routing: 'elbow', label: 'Elbow' },
  { routing: 'curved', label: 'Curved' },
]
export const isConnectorRouting = (value: unknown): value is ConnectorRouting =>
  CONNECTOR_ROUTINGS.some(item => item.routing === value)

export function endpointHeading(endpoint: ConnectorEndpoint, targets: ReadonlyMap<string, BoxObject>): Heading {
  if (endpoint.kind === 'free') return null
  const target = targets.get(endpoint.targetId)
  if (!target) return null
  const { u, v } = endpoint.anchor
  if (target.type === 'ellipse') {
    const dx = (u - 0.5) * target.w, dy = (v - 0.5) * target.h
    return Math.abs(dx) >= Math.abs(dy) ? { x: dx < 0 ? -1 : 1, y: 0 } : { x: 0, y: dy < 0 ? -1 : 1 }
  }
  const sides: [number, WorldPoint][] = [
    [u * target.w, { x: -1, y: 0 }], [(1 - u) * target.w, { x: 1, y: 0 }],
    [v * target.h, { x: 0, y: -1 }], [(1 - v) * target.h, { x: 0, y: 1 }],
  ]
  return sides.reduce((best, item) => item[0] < best[0] ? item : best)[1]
}

/** Free ends leave along the dominant axis toward the other end. */
function towards(from: WorldPoint, to: WorldPoint): WorldPoint {
  const dx = to.x - from.x, dy = to.y - from.y
  return Math.abs(dx) >= Math.abs(dy) ? { x: dx < 0 ? -1 : 1, y: 0 } : { x: 0, y: dy < 0 ? -1 : 1 }
}

const add = (p: WorldPoint, h: WorldPoint, k: number) => ({ x: p.x + h.x * k, y: p.y + h.y * k })
const same = (a: WorldPoint, b: WorldPoint) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01

export function elbowPoints(a: WorldPoint, b: WorldPoint, ha: WorldPoint, hb: WorldPoint): WorldPoint[] {
  const p1 = add(a, ha, STUB), p2 = add(b, hb, STUB)
  const aHorizontal = ha.x !== 0, bHorizontal = hb.x !== 0
  let middle: WorldPoint[]
  if (aHorizontal && bHorizontal) {
    if (ha.x === hb.x) {
      const x = ha.x > 0 ? Math.max(p1.x, p2.x) : Math.min(p1.x, p2.x)
      middle = [{ x, y: a.y }, { x, y: b.y }]
    } else if ((b.x - a.x) * ha.x > 0) {
      const x = (a.x + b.x) / 2
      middle = [{ x, y: a.y }, { x, y: b.y }]
    } else {
      const y = (a.y + b.y) / 2
      middle = [p1, { x: p1.x, y }, { x: p2.x, y }, p2]
    }
  } else if (!aHorizontal && !bHorizontal) {
    if (ha.y === hb.y) {
      const y = ha.y > 0 ? Math.max(p1.y, p2.y) : Math.min(p1.y, p2.y)
      middle = [{ x: a.x, y }, { x: b.x, y }]
    } else if ((b.y - a.y) * ha.y > 0) {
      const y = (a.y + b.y) / 2
      middle = [{ x: a.x, y }, { x: b.x, y }]
    } else {
      const x = (a.x + b.x) / 2
      middle = [p1, { x, y: p1.y }, { x, y: p2.y }, p2]
    }
  } else if (aHorizontal) {
    middle = (b.x - a.x) * ha.x > 0 && (a.y - b.y) * hb.y > 0 ? [{ x: b.x, y: a.y }] : [p1, { x: p1.x, y: p2.y }, p2]
  } else {
    middle = (b.y - a.y) * ha.y > 0 && (a.x - b.x) * hb.x > 0 ? [{ x: a.x, y: b.y }] : [p1, { x: p2.x, y: p1.y }, p2]
  }
  const points = [a, ...middle, b].filter((point, index, all) => index === 0 || !same(point, all[index - 1]!))
  // Drop points that sit on a straight run so corners are only drawn where the line turns.
  return points.filter((point, index) => {
    if (index === 0 || index === points.length - 1) return true
    const prev = points[index - 1]!, next = points[index + 1]!
    return Math.abs((point.x - prev.x) * (next.y - point.y) - (point.y - prev.y) * (next.x - point.x)) > 0.01
  })
}

const fmt = (n: number) => Number(n.toFixed(2))

function roundedPath(points: WorldPoint[]): string {
  let d = `M${fmt(points[0]!.x)} ${fmt(points[0]!.y)}`
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!, corner = points[i]!, next = points[i + 1]!
    const inLength = Math.hypot(corner.x - prev.x, corner.y - prev.y)
    const outLength = Math.hypot(next.x - corner.x, next.y - corner.y)
    const r = Math.min(CORNER, inLength / 2, outLength / 2)
    const before = { x: corner.x - (corner.x - prev.x) / inLength * r, y: corner.y - (corner.y - prev.y) / inLength * r }
    const after = { x: corner.x + (next.x - corner.x) / outLength * r, y: corner.y + (next.y - corner.y) / outLength * r }
    d += ` L${fmt(before.x)} ${fmt(before.y)} Q${fmt(corner.x)} ${fmt(corner.y)} ${fmt(after.x)} ${fmt(after.y)}`
  }
  const last = points[points.length - 1]!
  return `${d} L${fmt(last.x)} ${fmt(last.y)}`
}

function halfway(points: WorldPoint[]): WorldPoint {
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y))
  let remaining = lengths.reduce((sum, value) => sum + value, 0) / 2
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i]!
    if (remaining <= length && length > 0) {
      const a = points[i]!, b = points[i + 1]!
      return { x: a.x + (b.x - a.x) * remaining / length, y: a.y + (b.y - a.y) * remaining / length }
    }
    remaining -= length
  }
  return points[0]!
}

const degrees = (from: WorldPoint, to: WorldPoint) => Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI

export function routeConnector(
  routing: ConnectorRouting | undefined, a: WorldPoint, b: WorldPoint, headingA: Heading, headingB: Heading,
): ConnectorRoute {
  if (!routing || routing === 'straight' || same(a, b)) {
    return { d: `M${fmt(a.x)} ${fmt(a.y)} L${fmt(b.x)} ${fmt(b.y)}`, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, tip: b, angle: degrees(a, b) }
  }
  const ha = headingA ?? towards(a, b)
  const hb = headingB ?? towards(b, a)
  if (routing === 'curved') {
    const k = Math.min(220, Math.max(30, Math.hypot(b.x - a.x, b.y - a.y) * 0.45))
    const c1 = add(a, ha, k), c2 = add(b, hb, k)
    const at = (t: number, p0: number, p1: number, p2: number, p3: number) =>
      (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3
    return {
      d: `M${fmt(a.x)} ${fmt(a.y)} C${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(b.x)} ${fmt(b.y)}`,
      mid: { x: at(0.5, a.x, c1.x, c2.x, b.x), y: at(0.5, a.y, c1.y, c2.y, b.y) },
      tip: b,
      angle: degrees(c2, b),
    }
  }
  const points = elbowPoints(a, b, ha, hb)
  return { d: roundedPath(points), mid: halfway(points), tip: b, angle: degrees(points[points.length - 2]!, b) }
}
