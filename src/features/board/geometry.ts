import {
  getConnectorEndpointPoint,
  isBoxObject,
  type BoxObject,
  type CanvasObject,
  type ConnectorObject,
  type EndpointTargets,
} from './model'

export interface Bounds {
  x: number
  y: number
  w: number
  h: number
}

export interface WorldPoint {
  x: number
  y: number
}

export const getEndpointPoint = getConnectorEndpointPoint

export function getConnectorPoints(
  connector: ConnectorObject,
  objects: EndpointTargets,
): [WorldPoint, WorldPoint] {
  return [
    getEndpointPoint(connector.start, objects),
    getEndpointPoint(connector.end, objects),
  ]
}

export function getObjectBounds(object: CanvasObject, objects: CanvasObject[]): Bounds {
  if (isBoxObject(object)) {
    if (object.type === 'frame') {
      return {
        x: object.x,
        y: object.y,
        w: object.w,
        h: object.h,
      }
    }
    return { x: object.x, y: object.y, w: object.w, h: object.h }
  }

  return getConnectorBounds(...getConnectorPoints(object, objects))
}

export function getConnectorBounds(start: WorldPoint, end: WorldPoint): Bounds {
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  return {
    x,
    y,
    w: Math.max(1, Math.abs(end.x - start.x)),
    h: Math.max(1, Math.abs(end.y - start.y)),
  }
}

export function findPerimeterAnchor(object: BoxObject, point: WorldPoint): { u: number; v: number } {
  const cx = object.x + object.w / 2
  const cy = object.y + object.h / 2
  let dx = point.x - cx
  let dy = point.y - cy

  if (object.type === 'ellipse') {
    if (dx === 0 && dy === 0) dx = 1
    const rx = object.w / 2
    const ry = object.h / 2
    const factor = 1 / Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry))
    return {
      u: 0.5 + (dx * factor) / object.w,
      v: 0.5 + (dy * factor) / object.h,
    }
  }

  const left = Math.abs(point.x - object.x)
  const right = Math.abs(point.x - (object.x + object.w))
  const top = Math.abs(point.y - object.y)
  const bottom = Math.abs(point.y - (object.y + object.h))
  const nearest = Math.min(left, right, top, bottom)

  if (nearest === left) return { u: 0, v: clamp01((point.y - object.y) / object.h) }
  if (nearest === right) return { u: 1, v: clamp01((point.y - object.y) / object.h) }
  if (nearest === top) return { u: clamp01((point.x - object.x) / object.w), v: 0 }
  return { u: clamp01((point.x - object.x) / object.w), v: 1 }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function boundsContain(outer: Bounds, inner: Bounds): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  )
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return (
    a.x <= b.x + b.w &&
    a.x + a.w >= b.x &&
    a.y <= b.y + b.h &&
    a.y + a.h >= b.y
  )
}

export function segmentIntersectsBounds(
  start: WorldPoint,
  end: WorldPoint,
  bounds: Bounds,
  tolerance = 0,
): boolean {
  const expanded = {
    x: bounds.x - tolerance,
    y: bounds.y - tolerance,
    w: bounds.w + tolerance * 2,
    h: bounds.h + tolerance * 2,
  }
  if (pointInBounds(start, expanded) || pointInBounds(end, expanded)) return true

  const corners = [
    { x: expanded.x, y: expanded.y },
    { x: expanded.x + expanded.w, y: expanded.y },
    { x: expanded.x + expanded.w, y: expanded.y + expanded.h },
    { x: expanded.x, y: expanded.y + expanded.h },
  ]
  return corners.some((corner, index) =>
    segmentsIntersect(start, end, corner, corners[(index + 1) % corners.length]!),
  )
}

function pointInBounds(point: WorldPoint, bounds: Bounds): boolean {
  return (
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.w &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.h
  )
}

function segmentsIntersect(a: WorldPoint, b: WorldPoint, c: WorldPoint, d: WorldPoint): boolean {
  const orientation = (p: WorldPoint, q: WorldPoint, r: WorldPoint) =>
    (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y)
  const onSegment = (p: WorldPoint, q: WorldPoint, r: WorldPoint) =>
    q.x <= Math.max(p.x, r.x) &&
    q.x >= Math.min(p.x, r.x) &&
    q.y <= Math.max(p.y, r.y) &&
    q.y >= Math.min(p.y, r.y)

  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)

  if (o1 === 0 && onSegment(a, c, b)) return true
  if (o2 === 0 && onSegment(a, d, b)) return true
  if (o3 === 0 && onSegment(c, a, d)) return true
  if (o4 === 0 && onSegment(c, b, d)) return true
  return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0)
}

export function marqueeContainsObject(
  object: CanvasObject,
  marquee: Bounds,
  objects: CanvasObject[],
): boolean {
  if (object.type === 'connector') {
    const [start, end] = getConnectorPoints(object, objects)
    return pointInBounds(start, marquee) && pointInBounds(end, marquee)
  }
  return boundsContain(marquee, getObjectBounds(object, objects))
}

export function marqueeIntersectsObject(
  object: CanvasObject,
  marquee: Bounds,
  objects: CanvasObject[],
  tolerance: number,
): boolean {
  if (object.type === 'connector') {
    const [start, end] = getConnectorPoints(object, objects)
    return segmentIntersectsBounds(start, end, marquee, tolerance)
  }

  const objectBounds = getObjectBounds(object, objects)
  if (object.type === 'ellipse') {
    const cx = object.x + object.w / 2
    const cy = object.y + object.h / 2
    const rx = object.w / 2
    const ry = object.h / 2
    const closestX = Math.min(Math.max(cx, marquee.x), marquee.x + marquee.w)
    const closestY = Math.min(Math.max(cy, marquee.y), marquee.y + marquee.h)
    const distance = ((closestX - cx) ** 2) / (rx * rx) + ((closestY - cy) ** 2) / (ry * ry)
    return distance <= 1 || boundsContain(marquee, objectBounds)
  }
  return boundsIntersect(objectBounds, marquee)
}

export function getMarqueeSelection(
  objects: CanvasObject[],
  marquee: Bounds,
  direction: 'contain' | 'intersect',
  tolerance: number,
): string[] {
  return objects
    .filter((object) =>
      direction === 'contain'
        ? marqueeContainsObject(object, marquee, objects)
        : marqueeIntersectsObject(object, marquee, objects, tolerance),
    )
    .map((object) => object.id)
}

export function boundsForTextOverlay(
  object: BoxObject,
  scale: number,
  translation: WorldPoint,
): Bounds {
  return {
    x: translation.x + object.x * scale,
    y: translation.y + object.y * scale,
    w: object.w * scale,
    h: object.h * scale,
  }
}

export function pointToSegmentDistance(point: WorldPoint, start: WorldPoint, end: WorldPoint): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y)
  const t = Math.max(
    0,
    Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared),
  )
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy))
}
