import { describe, expect, it } from 'vitest'
import { fitBounds, screenToWorld, zoomAtPoint, type Viewport } from './coordinates'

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

  it('fits world bounds into the view and keeps their center centered', () => {
    const bounds = { x: 100, y: 200, w: 400, h: 200 }
    const viewport = fitBounds(bounds, 1000, 800)

    expect(viewport.scale).toBe(2.1)
    expect(screenToWorld({ x: 500, y: 400 }, viewport)).toEqual({ x: 300, y: 300 })
  })

  it('clamps fit zoom to the supported minimum and maximum', () => {
    expect(fitBounds({ x: 0, y: 0, w: 10000, h: 10000 }, 400, 300).scale).toBe(0.25)
    expect(fitBounds({ x: 0, y: 0, w: 1, h: 1 }, 400, 300).scale).toBe(3)
  })
})
