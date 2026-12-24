export interface Point {
  x: number
  y: number
}

export interface CanvasBounds {
  x: number
  y: number
  w: number
  h: number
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

export function fitBounds(
  bounds: CanvasBounds,
  width: number,
  height: number,
  padding = 80,
): Viewport {
  const availableWidth = Math.max(1, width - padding * 2)
  const availableHeight = Math.max(1, height - padding * 2)
  const scale = Math.min(
    MAX_ZOOM,
    Math.max(
      MIN_ZOOM,
      Math.min(availableWidth / Math.max(1, bounds.w), availableHeight / Math.max(1, bounds.h)),
    ),
  )
  return {
    scale,
    x: width / 2 - (bounds.x + bounds.w / 2) * scale,
    y: height / 2 - (bounds.y + bounds.h / 2) * scale,
  }
}
