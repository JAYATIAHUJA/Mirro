import type { Bounds } from './geometry'
import type { Viewport } from './coordinates'

export function placeSelectionToolbar(
  bounds: Bounds,
  viewport: Viewport,
  screen: { width: number; height: number },
  toolbar: { width: number; height: number },
) {
  const x = viewport.x + bounds.x * viewport.scale
  const y = viewport.y + bounds.y * viewport.scale
  const right = x + bounds.w * viewport.scale
  const bottom = y + bounds.h * viewport.scale
  const minX = screen.width >= 760 && screen.height >= 460 ? 72 : 10
  const maxX = Math.max(minX, screen.width - toolbar.width - 10)
  const minY = 54
  const maxY = Math.max(minY, screen.height - toolbar.height - 108)
  const gap = 10
  const visible = right >= minX && x <= screen.width - 10 && bottom >= minY && y <= screen.height - 60
  const upper = y - toolbar.height - gap
  const lower = bottom + gap
  const above = visible && upper >= minY
  const anchored = above || (visible && lower <= maxY)
  const left = Math.min(maxX, Math.max(minX,
    (anchored ? (Math.max(minX, x) + Math.min(screen.width - 10, right)) / 2 : screen.width / 2) - toolbar.width / 2,
  ))
  const top = !anchored ? minY : above ? Math.min(maxY, upper) : lower
  const panelClearance = 174
  const opensUp = (above && top - minY >= panelClearance)
    || (top - minY > screen.height - top - toolbar.height && screen.height - top - toolbar.height < panelClearance)
  return {
    left,
    top,
    placement: opensUp ? 'selection-above' : 'selection-below',
  } as const
}
