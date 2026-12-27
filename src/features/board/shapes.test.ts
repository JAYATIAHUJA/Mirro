import { describe, expect, it } from 'vitest'
import { isBoardState } from './boardStorage'
import { createInitialBoard, MIN_OBJECT_SIZE } from './model'
import { clickBounds, dashPattern, dragBounds, makeBox, placesOnClick, SHAPE_KINDS, shapePath, shapeTextArea } from './shapes'

describe('shape creation bounds', () => {
  it('places only stickies and text on a click; shapes and frames are drawn', () => {
    expect(placesOnClick('sticky')).toBe(true)
    expect(placesOnClick('text')).toBe(true)
    expect(placesOnClick('rectangle')).toBe(false)
    expect(placesOnClick('ellipse')).toBe(false)
    expect(placesOnClick('frame')).toBe(false)
  })

  it('centres a clicked shape on the pointer at its default size', () => {
    expect(clickBounds('rectangle', { x: 100, y: 100 })).toEqual({ x: 10, y: 40, w: 180, h: 120 })
    expect(clickBounds('rectangle', { x: 0, y: 0 }, 'pill')).toEqual({ x: -90, y: -36, w: 180, h: 72 })
  })

  it('starts text at the pointer like a caret', () => {
    expect(clickBounds('text', { x: 50, y: 50 })).toEqual({ x: 50, y: 18, w: 240, h: 64 })
  })

  it('draws in any direction from the start point', () => {
    expect(dragBounds({ x: 10, y: 10 }, { x: 110, y: 60 })).toEqual({ x: 10, y: 10, w: 100, h: 50 })
    expect(dragBounds({ x: 110, y: 60 }, { x: 10, y: 10 })).toEqual({ x: 10, y: 10, w: 100, h: 50 })
  })

  it('keeps equal sides with Shift and grows from the centre with Alt', () => {
    expect(dragBounds({ x: 0, y: 0 }, { x: -80, y: 30 }, { square: true })).toEqual({ x: -80, y: 0, w: 80, h: 80 })
    expect(dragBounds({ x: 100, y: 100 }, { x: 140, y: 120 }, { fromCenter: true })).toEqual({ x: 60, y: 80, w: 80, h: 40 })
  })

  it('never produces a box smaller than the minimum size', () => {
    const bounds = dragBounds({ x: 0, y: 0 }, { x: 1, y: 1 })
    expect(bounds.w).toBe(MIN_OBJECT_SIZE)
    expect(bounds.h).toBe(MIN_OBJECT_SIZE)
  })
})

describe('shape geometry', () => {
  it('produces closed path data inside the box for every shape', () => {
    for (const { kind } of SHAPE_KINDS) {
      const path = shapePath(kind, 200, 120)
      expect(path.startsWith('M')).toBe(true)
      const numbers = path.replace(/A[^A-Z]*?(?=[A-Z]|$)/g, '').match(/-?\d+(\.\d+)?/g)!.map(Number)
      for (const value of numbers) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(200)
      }
    }
  })

  it('keeps every text area inside its shape box', () => {
    for (const { kind } of SHAPE_KINDS) {
      const area = shapeTextArea(kind, 200, 120)
      expect(area.x).toBeGreaterThanOrEqual(0)
      expect(area.y).toBeGreaterThanOrEqual(0)
      expect(area.x + area.w).toBeLessThanOrEqual(200)
      expect(area.y + area.h).toBeLessThanOrEqual(120)
    }
  })

  it('scales dash patterns with the stroke width and leaves solid lines plain', () => {
    expect(dashPattern('solid', 2)).toBeUndefined()
    expect(dashPattern(undefined, 2)).toBeUndefined()
    expect(dashPattern('dashed', 4)![0]).toBeGreaterThan(dashPattern('dashed', 1)![0])
    expect(dashPattern('dotted', 2)).toHaveLength(2)
  })
})

describe('makeBox', () => {
  it('stores a non-default shape on rectangles and centres their label', () => {
    const box = makeBox('rectangle', { x: 0, y: 0 }, undefined, { shape: 'diamond' })
    expect(box).toMatchObject({ type: 'rectangle', shape: 'diamond', textAlign: 'center', w: 180, h: 140 })
    expect(makeBox('rectangle', { x: 0, y: 0 })).not.toHaveProperty('shape')
  })

  it('uses a drawn size and rejects tools that are not boxes', () => {
    expect(makeBox('sticky', { x: 5, y: 6 }, 'Hi', { w: 300, h: 90 })).toMatchObject({ x: 5, y: 6, w: 300, h: 90, text: 'Hi' })
    expect(makeBox('connector', { x: 0, y: 0 })).toBeUndefined()
  })

  it('round-trips through board validation, which rejects unknown shapes and patterns', () => {
    const box = makeBox('rectangle', { x: 0, y: 0 }, undefined, { shape: 'cylinder' })!
    const board = { ...createInitialBoard(), objects: [{ ...box, strokeStyle: 'dashed' }] }
    expect(isBoardState(board)).toBe(true)
    expect(isBoardState({ ...board, objects: [{ ...box, shape: 'blob' }] })).toBe(false)
    expect(isBoardState({ ...board, objects: [{ ...box, strokeStyle: 'wavy' }] })).toBe(false)
    const sticky = makeBox('sticky', { x: 0, y: 0 })!
    expect(isBoardState({ ...board, objects: [{ ...sticky, shape: 'diamond' }] })).toBe(false)
  })
})
