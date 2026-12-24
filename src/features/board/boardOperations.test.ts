import { describe, expect, it } from 'vitest'
import { cloneClipboard, cloneObjects, createClipboard, getClipboardSelection } from './boardOperations'
import { boardReducer, createInitialBoard, type CanvasObject, type RectangleObject } from './model'
import type { ConnectorObject } from './model'

const shape: RectangleObject = {
  id: 'shape',
  type: 'rectangle',
  x: 10,
  y: 20,
  w: 100,
  h: 60,
  text: 'Shape',
  fill: '#fffefa',
  stroke: '#aaa6b4',
  strokeWidth: 1,
  textColor: '#28272e',
  fontSize: 16,
  textAlign: 'left',
}

const boundConnector: ConnectorObject = {
  id: 'connector',
  type: 'connector',
  text: '',
  start: { kind: 'bound', targetId: shape.id, anchor: { u: 1, v: 0.5 } },
  end: { kind: 'free', x: 200, y: 120 },
  stroke: '#5953c8',
  strokeWidth: 2,
  arrowHead: 'end',
}

describe('board operations', () => {
  it('expands a copied frame to include its members', () => {
    const state = boardReducer(createInitialBoard(), {
      type: 'objects/added',
      objects: [
        { ...shape, x: 40, y: 60 },
        {
          id: 'frame',
          type: 'frame',
          x: 0,
          y: 0,
          w: 500,
          h: 400,
          text: 'Frame',
          fill: '#fffefa',
          stroke: '#aaa6b4',
          strokeWidth: 1,
          textColor: '#28272e',
          fontSize: 16,
          textAlign: 'left',
        },
      ],
    })

    expect(getClipboardSelection(state, ['frame']).map((object) => object.id))
      .toEqual(['shape', 'frame'])
  })

  it('remaps copied connector bindings, shifts free endpoints, and retries colliding IDs', () => {
    const board = { ...createInitialBoard(), objects: [shape, boundConnector] as CanvasObject[] }
    const ids = ['shape', 'fresh-shape', 'connector', 'fresh-connector']
    const clones = cloneObjects(board, board.objects, 24, () => ids.shift() ?? 'fresh')
    const clonedShape = clones.find((object) => object.type === 'rectangle')
    const clonedConnector = clones.find((object) => object.type === 'connector')

    expect(clonedShape?.id).toBe('fresh-shape')
    expect(clonedConnector).toMatchObject({
      id: 'fresh-connector',
      start: { kind: 'bound', targetId: 'fresh-shape' },
      end: { kind: 'free', x: 224, y: 144 },
    })
    expect(shape.id).toBe('shape')
  })

  it('detaches clipboard endpoints if an uncopied target is deleted before paste', () => {
    const board = { ...createInitialBoard(), objects: [shape, boundConnector] as CanvasObject[] }
    const clipboard = createClipboard(board, [boundConnector.id])!
    const afterDelete = boardReducer(board, { type: 'objects/deleted', ids: [shape.id] })
    const clone = cloneClipboard(afterDelete, clipboard, 24, () => 'pasted-connector')[0]

    expect(clone).toMatchObject({
      type: 'connector',
      start: { kind: 'free', x: shape.x + shape.w + 24, y: shape.y + shape.h / 2 + 24 },
    })
  })
})
