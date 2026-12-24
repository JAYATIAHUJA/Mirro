export interface Point {
  x: number
  y: number
}

export interface Viewport {
  x: number
  y: number
  scale: number
}

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 3

export function screenToWorld(point: Point, viewport: Viewport): Point {
  return {
    x: (point.x - viewport.x) / viewport.scale,
    y: (point.y - viewport.y) / viewport.scale,
  }
}

export function zoomAtPoint(
  viewport: Viewport,
  point: Point,
  requestedScale: number,
): Viewport {
  const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, requestedScale))
  const worldPoint = screenToWorld(point, viewport)

  return {
    scale,
    x: point.x - worldPoint.x * scale,
    y: point.y - worldPoint.y * scale,
  }
}
