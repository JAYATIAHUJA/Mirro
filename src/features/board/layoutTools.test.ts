import { describe, expect, it } from 'vitest'
import { arrangeMoves, connectedCopy, snapMove, snapTargets } from './layoutTools'
import type { BoxObject, CanvasObject } from './model'
import { makeBox } from './shapes'

const box = (id: string, x: number, y: number, w = 100, h = 60, extra: Partial<BoxObject> = {}): BoxObject =>
  ({ ...makeBox('rectangle', { x, y }, '', { w, h })!, id, ...extra } as BoxObject)

describe('connectedCopy', () => {
  it('places a blank copy beside the source and joins them with a bound arrow', () => {
    const source = box('a', 0, 0, 100, 60, { text: 'Start', shape: 'diamond' } as Partial<BoxObject>)
    const [copy, arrow] = connectedCopy(source, 'right', [source])
    expect(copy).toMatchObject({ type: 'rectangle', shape: 'diamond', x: 172, y: 0, w: 100, h: 60, text: '' })
    expect(copy.id).not.toBe('a')
    expect(arrow).toMatchObject({
      type: 'connector', arrowHead: 'end',
      start: { kind: 'bound', targetId: 'a', anchor: { u: 1, v: 0.5 } },
      end: { kind: 'bound', targetId: copy.id, anchor: { u: 0, v: 0.5 } },
    })
  })

  it('slides along the side when the spot is taken', () => {
    const source = box('a', 0, 0)
    const blocker = box('b', 0, 140)
    const [copy] = connectedCopy(source, 'bottom', [source, blocker])
    expect(copy.y).toBe(132)
    expect(copy.x).toBeGreaterThanOrEqual(100)
  })

  it('does not copy frame membership or stacking order', () => {
    const source = box('a', 0, 0, 100, 60, { frameId: 'f', z: 4 })
    const [copy] = connectedCopy(source, 'left', [source])
    expect(copy).not.toHaveProperty('frameId')
    expect(copy).not.toHaveProperty('z')
    expect(copy.x).toBe(-172)
  })
})

describe('arrangeMoves', () => {
  const objects: CanvasObject[] = [box('a', 0, 0, 100, 50), box('b', 40, 100, 60, 50), box('c', 300, 30, 80, 80)]
  const apply = (command: Parameters<typeof arrangeMoves>[1], items = objects) => {
    const moves = new Map(arrangeMoves(items, command).map(m => [m.id, m]))
    return items.map(item => {
      const b = item as BoxObject
      const move = moves.get(b.id)
      return { id: b.id, x: b.x + (move?.dx ?? 0), y: b.y + (move?.dy ?? 0), w: b.w, h: b.h }
    })
  }

  it('aligns edges and centres', () => {
    expect(apply('align-left').map(b => b.x)).toEqual([0, 0, 0])
    expect(apply('align-right').map(b => b.x + b.w)).toEqual([380, 380, 380])
    expect(apply('align-middle').map(b => b.y + b.h / 2)).toEqual([75, 75, 75])
    expect(apply('align-bottom').map(b => b.y + b.h)).toEqual([150, 150, 150])
  })

  it('distributes equal gaps between neighbours', () => {
    const result = apply('distribute-horizontal').sort((a, b) => a.x - b.x)
    const gaps = result.slice(1).map((b, i) => b.x - (result[i].x + result[i].w))
    expect(gaps[0]).toBeCloseTo(gaps[1])
    expect(result[0].x).toBe(0)
    expect(result[2].x + result[2].w).toBe(380)
  })

  it('tidies objects into a grid without overlaps', () => {
    const result = apply('tidy')
    for (const a of result) for (const b of result) {
      if (a === b) continue
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
    }
  })

  it('moves a frame once and leaves its children to ride along', () => {
    const frame = { ...makeBox('frame', { x: 200, y: 0 })!, id: 'f' } as BoxObject
    const child = box('child', 220, 40, 50, 50, { frameId: 'f' })
    const moves = arrangeMoves([box('a', 0, 0), frame, child], 'align-top')
    expect(moves.map(m => m.id)).not.toContain('child')
  })

  it('needs at least two objects', () => {
    expect(arrangeMoves([objects[0]], 'align-left')).toEqual([])
  })
})

describe('snapMove', () => {
  const targets = snapTargets([{ x: 200, y: 0, w: 100, h: 100 }])

  it('pulls a nearby edge onto a target edge and reports a guide', () => {
    const result = snapMove({ x: 0, y: 0, w: 50, h: 50 }, 146, 3, targets, 6)
    expect(result.dx).toBe(150)
    expect(result.dy).toBe(0)
    expect(result.guides.some(guide => guide.axis === 'x' && guide.at === 200)).toBe(true)
    expect(result.guides.some(guide => guide.axis === 'y' && guide.at === 0)).toBe(true)
  })

  it('leaves the move alone outside the threshold', () => {
    expect(snapMove({ x: 0, y: 0, w: 50, h: 50 }, 120, 300, targets, 6)).toEqual({ dx: 120, dy: 300, guides: [] })
  })
})
