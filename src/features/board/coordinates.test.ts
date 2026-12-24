import { describe, expect, it } from 'vitest'
import { screenToWorld, zoomAtPoint, type Viewport } from './coordinates'

describe('canvas coordinate transforms', () => {
  it('converts screen coordinates to world coordinates', () => {
    const viewport: Viewport = { x: 40, y: -20, scale: 2 }

    expect(screenToWorld({ x: 140, y: 80 }, viewport)).toEqual({ x: 50, y: 50 })
  })

  it('keeps the cursor anchored while zooming', () => {
    const viewport: Viewport = { x: -30, y: 25, scale: 1 }
    const cursor = { x: 240, y: 180 }
    const next = zoomAtPoint(viewport, cursor, 2)

    expect(screenToWorld(cursor, next)).toEqual(screenToWorld(cursor, viewport))
  })

  it('clamps zoom to the supported range without shifting the anchor', () => {
    const viewport: Viewport = { x: 10, y: 5, scale: 1 }
    const cursor = { x: 200, y: 150 }
    const next = zoomAtPoint(viewport, cursor, 100)

    expect(next.scale).toBe(3)
    expect(screenToWorld(cursor, next)).toEqual(screenToWorld(cursor, viewport))
  })
})
