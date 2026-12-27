import { describe, expect, it } from 'vitest'
import { fitBounds, nextZoomStep, readWheel, screenToWorld, zoomAtPoint, type Viewport } from './coordinates'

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

    expect(next.scale).toBe(4)
    expect(screenToWorld(cursor, next)).toEqual(screenToWorld(cursor, viewport))
  })

  it('fits world bounds into the view and keeps their center centered', () => {
    const bounds = { x: 100, y: 200, w: 400, h: 200 }
    const viewport = fitBounds(bounds, 1000, 800)

    expect(viewport.scale).toBe(2.1)
    expect(screenToWorld({ x: 500, y: 400 }, viewport)).toEqual({ x: 300, y: 300 })
  })

  it('clamps fit zoom to the supported minimum and maximum', () => {
    expect(fitBounds({ x: 0, y: 0, w: 100000, h: 100000 }, 400, 300).scale).toBe(0.1)
    expect(fitBounds({ x: 0, y: 0, w: 1, h: 1 }, 400, 300).scale).toBe(4)
  })

  it('steps through preset zoom levels', () => {
    expect(nextZoomStep(1, 1)).toBe(1.25)
    expect(nextZoomStep(1, -1)).toBe(0.75)
    expect(nextZoomStep(1.1, -1)).toBe(1)
    expect(nextZoomStep(4, 1)).toBe(4)
    expect(nextZoomStep(0.1, -1)).toBe(0.1)
  })

  it('pans on trackpad scrolls and zooms on pinch or mouse wheel notches', () => {
    const base = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false }
    expect(readWheel({ ...base, deltaX: 4, deltaY: 12 })).toEqual({ kind: 'pan', dx: -4, dy: -12 })
    expect(readWheel({ ...base, deltaY: 100 })).toEqual({ kind: 'zoom', factor: 1 / 1.1 })
    expect(readWheel({ ...base, deltaY: -3, deltaMode: 1 }).kind).toBe('zoom')
    const pinch = readWheel({ ...base, deltaY: -8, ctrlKey: true })
    expect(pinch.kind === 'zoom' && pinch.factor).toBeGreaterThan(1)
    expect(readWheel({ ...base, deltaY: 100, shiftKey: true })).toEqual({ kind: 'pan', dx: -100, dy: 0 })
  })
})
