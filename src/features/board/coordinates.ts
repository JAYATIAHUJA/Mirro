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

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 4
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const

export type WheelIntent = { kind: 'zoom'; factor: number } | { kind: 'pan'; dx: number; dy: number }

export function nextZoomStep(scale: number, direction: 1 | -1): number {
  const steps = direction > 0 ? ZOOM_STEPS : [...ZOOM_STEPS].reverse()
  return steps.find(step => direction > 0 ? step > scale + 0.001 : step < scale - 0.001) ?? (direction > 0 ? MAX_ZOOM : MIN_ZOOM)
}

// Trackpads report small pixel deltas (often with deltaX) and pinch arrives as ctrl+wheel;
// a mouse wheel reports large vertical notches. Scroll pans on trackpads and zooms on mice.
export function readWheel(event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): WheelIntent {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1
  const dx = event.deltaX * unit
  const dy = event.deltaY * unit
  if (event.ctrlKey || event.metaKey) {
    return { kind: 'zoom', factor: Math.exp(-Math.max(-30, Math.min(30, dy)) * 0.01) }
  }
  if (event.shiftKey) return { kind: 'pan', dx: -(dx || dy), dy: 0 }
  if (event.deltaMode === 1 || (dx === 0 && Math.abs(dy) >= 50)) {
    return { kind: 'zoom', factor: dy > 0 ? 1 / 1.1 : 1.1 }
  }
  return { kind: 'pan', dx: -dx, dy: -dy }
}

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
