import { describe, expect, it } from 'vitest'
import { createSampleBoard } from './sampleBoard'

describe('sample board', () => {
  it('creates a representative board with unique IDs, frame members, and bound connectors', () => {
    let nextId = 0
    const board = createSampleBoard(() => `sample-${++nextId}`)
    const ids = board.objects.map((object) => object.id)
    const types = new Set(board.objects.map((object) => object.type))
    const connectors = board.objects.filter((object) => object.type === 'connector')
    const targets = new Set(board.objects.map((object) => object.id))

    expect(new Set(ids).size).toBe(ids.length)
    expect(types).toEqual(new Set(['frame', 'sticky', 'text', 'rectangle', 'ellipse', 'connector']))
    expect(board.objects.some((object) => object.type !== 'frame' && object.frameId)).toBe(true)
    expect(connectors).toHaveLength(2)
    for (const connector of connectors) {
      if (connector.type !== 'connector') continue
      expect(connector.start.kind).toBe('bound')
      expect(connector.end.kind).toBe('bound')
      if (connector.start.kind === 'bound') expect(targets.has(connector.start.targetId)).toBe(true)
      if (connector.end.kind === 'bound') expect(targets.has(connector.end.targetId)).toBe(true)
    }
  })
})
