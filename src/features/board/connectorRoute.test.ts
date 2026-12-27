import { describe, expect, it } from 'vitest'
import { elbowPoints, endpointHeading, routeConnector } from './connectorRoute'
import { makeBox } from './shapes'

const right = { x: 1, y: 0 }, left = { x: -1, y: 0 }, down = { x: 0, y: 1 }, up = { x: 0, y: -1 }

describe('connector routing', () => {
  it('reads the side a bound endpoint leaves from', () => {
    const box = { ...makeBox('rectangle', { x: 0, y: 0 })!, id: 'box' }
    const targets = new Map([['box', box]])
    expect(endpointHeading({ kind: 'bound', targetId: 'box', anchor: { u: 1, v: 0.5 } }, targets)).toEqual(right)
    expect(endpointHeading({ kind: 'bound', targetId: 'box', anchor: { u: 0.5, v: 0 } }, targets)).toEqual(up)
    expect(endpointHeading({ kind: 'free', x: 0, y: 0 }, targets)).toBeNull()
  })

  it('joins facing sides with a single Z bend and keeps aligned ones straight', () => {
    expect(elbowPoints({ x: 0, y: 0 }, { x: 200, y: 100 }, right, left)).toEqual([
      { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 },
    ])
    expect(elbowPoints({ x: 0, y: 0 }, { x: 200, y: 0 }, right, left)).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }])
  })

  it('uses one corner between a side and a top, and only right angles everywhere', () => {
    expect(elbowPoints({ x: 0, y: 0 }, { x: 200, y: 150 }, right, up)).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 150 }])
    for (const [ha, hb] of [[right, right], [right, right], [down, down], [right, down], [up, left], [left, right]] as const) {
      const points = elbowPoints({ x: 0, y: 0 }, { x: -120, y: 90 }, ha, hb)
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
        expect(a.x === b.x || a.y === b.y).toBe(true)
      }
      // The first leg leaves in the endpoint's direction rather than cutting back through the shape.
      const first = points[1]!
      expect(Math.sign(first.x - 0) === ha.x || Math.sign(first.y - 0) === ha.y).toBe(true)
    }
  })

  it('places labels on the route and points the arrow along the last leg', () => {
    const elbow = routeConnector('elbow', { x: 0, y: 0 }, { x: 200, y: 150 }, right, up)
    expect(elbow.angle).toBe(90)
    expect(elbow.d).toContain('Q')
    expect(elbow.mid).toEqual({ x: 175, y: 0 })
    const curved = routeConnector('curved', { x: 0, y: 0 }, { x: 200, y: 0 }, right, left)
    expect(curved.d.startsWith('M0 0 C')).toBe(true)
    expect(curved.mid.x).toBeCloseTo(100)
    expect(routeConnector(undefined, { x: 0, y: 0 }, { x: 10, y: 10 }, null, null).d).toBe('M0 0 L10 10')
  })
})
