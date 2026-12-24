import { describe, expect, it } from 'vitest'
import { placeSelectionToolbar } from './selectionPlacement'

const screen = { width: 1000, height: 700 }
const toolbar = { width: 160, height: 42 }
const camera = { x: 0, y: 0, scale: 1 }

describe('selection toolbar placement', () => {
  it('projects the selection through the camera and leaves clearance above it', () => {
    expect(placeSelectionToolbar(
      { x: 200, y: 100, w: 100, h: 80 }, { x: 20, y: 30, scale: 2 }, screen, toolbar,
    )).toEqual({ left: 440, top: 178, placement: 'selection-below' })
  })

  it('moves below a selection near the header and clears the desktop tool rail', () => {
    expect(placeSelectionToolbar(
      { x: 50, y: 60, w: 40, h: 40 }, camera, screen, toolbar,
    )).toEqual({ left: 72, top: 110, placement: 'selection-below' })
  })

  it('clamps at the right edge and opens upward near the dock', () => {
    expect(placeSelectionToolbar(
      { x: 292, y: 520, w: 45, h: 40 }, camera, { width: 320, height: 640 }, toolbar,
    )).toEqual({ left: 150, top: 468, placement: 'selection-above' })
  })

  it('opens away from the selection when there is room above the toolbar', () => {
    expect(placeSelectionToolbar(
      { x: 190, y: 295, w: 120, h: 90 }, camera, screen, toolbar,
    ).placement).toBe('selection-above')
  })

  it('uses a stable fallback for a selection that fills or leaves the viewport', () => {
    const fallback = { left: 420, top: 54, placement: 'selection-below' }
    expect(placeSelectionToolbar({ x: -40, y: -60, w: 1100, h: 900 }, camera, screen, toolbar)).toEqual(fallback)
    expect(placeSelectionToolbar({ x: -200, y: 50, w: 100, h: 100 }, camera, screen, toolbar)).toEqual(fallback)
  })
})
