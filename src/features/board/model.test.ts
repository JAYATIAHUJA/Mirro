import { describe, expect, it } from 'vitest'
import {
  boardReducer,
  createInitialBoard,
  getMovementIds,
  type ConnectorObject,
  type FrameObject,
  type StickyNoteObject,
} from './model'

const frame: FrameObject = {
  id: 'frame-a',
  type: 'frame',
  x: 0,
  y: 0,
  w: 500,
  h: 400,
  text: 'Plan',
  fill: '#fffefa',
  stroke: '#aaa6b4',
  strokeWidth: 1,
  textColor: '#28272e',
  fontSize: 16,
  textAlign: 'left',
}

const note: StickyNoteObject = {
  id: 'note-a',
  type: 'sticky',
  x: 40,
  y: 60,
  w: 220,
  h: 160,
  text: '',
  fill: '#f6e8b6',
  stroke: '#e5d7a8',
  strokeWidth: 1,
  textColor: '#28272e',
  fontSize: 15,
  textAlign: 'left',
}

const connector: ConnectorObject = {
  id: 'connector-a',
  type: 'connector',
  text: '',
  start: { kind: 'free', x: 100, y: 100 },
  end: { kind: 'free', x: 200, y: 180 },
  stroke: '#5953c8',
  strokeWidth: 2,
  arrowHead: 'end',
}

describe('boardReducer', () => {
  it('creates, resizes, and deletes an object without changing its stable ID', () => {
    const added = boardReducer(createInitialBoard(), { type: 'object/added', object: note })
    const resized = boardReducer(added, {
      type: 'object/geometryChanged',
      id: note.id,
      x: 50,
      y: 70,
      w: 240,
      h: 180,
    })

    expect(resized.objects[0]).toMatchObject({
      id: note.id,
      x: 50,
      y: 70,
      w: 240,
      h: 180,
    })
    expect(boardReducer(resized, { type: 'objects/deleted', ids: [note.id] }).objects).toEqual([])
  })

  it('adds a note to a containing frame and moves the frame and member once', () => {
    const withFrame = boardReducer(createInitialBoard(), { type: 'object/added', object: frame })
    const withNote = boardReducer(withFrame, { type: 'object/added', object: note })
    const member = withNote.objects.find((object) => object.id === note.id)

    expect(member).toMatchObject({ frameId: frame.id })
    expect(getMovementIds(withNote, [frame.id, note.id])).toEqual([frame.id, note.id])

    const moved = boardReducer(withNote, {
      type: 'objects/moved',
      ids: [frame.id, note.id],
      dx: 25,
      dy: 35,
    })

    expect(moved.objects.find((object) => object.id === frame.id)).toMatchObject({ x: 25, y: 35 })
    expect(moved.objects.find((object) => object.id === note.id)).toMatchObject({ x: 65, y: 95 })
  })

  it('detaches an object moved outside its frame and changes text/style immutably', () => {
    const withFrame = boardReducer(createInitialBoard(), { type: 'object/added', object: frame })
    const withNote = boardReducer(withFrame, { type: 'object/added', object: note })
    const moved = boardReducer(withNote, {
      type: 'objects/moved',
      ids: [note.id],
      dx: 600,
      dy: 0,
    })
    const edited = boardReducer(moved, {
      type: 'object/textChanged',
      id: note.id,
      text: 'Keep doing',
    })
    const styled = boardReducer(edited, {
      type: 'object/styleChanged',
      id: note.id,
      style: { fill: '#d8e6d6', textAlign: 'center' },
    })

    expect(moved.objects.find((object) => object.id === note.id)).toMatchObject({
      x: 640,
      frameId: undefined,
    })
    expect(styled.objects.find((object) => object.id === note.id)).toMatchObject({
      text: 'Keep doing',
      fill: '#d8e6d6',
      textAlign: 'center',
    })
    expect(note).toMatchObject({ x: 40, text: '', fill: '#f6e8b6' })
  })

  it('reconciles existing objects when a frame is created around them', () => {
    const withNote = boardReducer(createInitialBoard(), { type: 'object/added', object: note })
    const withFrame = boardReducer(withNote, { type: 'object/added', object: frame })

    expect(withFrame.objects.find((object) => object.id === note.id)).toMatchObject({
      frameId: frame.id,
    })
  })

  it('assigns contained connectors to frames and moves them with their frame', () => {
    const withFrame = boardReducer(createInitialBoard(), { type: 'object/added', object: frame })
    const withConnector = boardReducer(withFrame, {
      type: 'object/added',
      object: connector,
    })
    const member = withConnector.objects.find((object) => object.id === connector.id)

    expect(member).toMatchObject({ frameId: frame.id })
    expect(getMovementIds(withConnector, [frame.id])).toEqual([frame.id, connector.id])

    const moved = boardReducer(withConnector, {
      type: 'objects/moved',
      ids: [frame.id],
      dx: 30,
      dy: 20,
    })
    expect(moved.objects.find((object) => object.id === connector.id)).toMatchObject({
      start: { kind: 'free', x: 130, y: 120 },
      end: { kind: 'free', x: 230, y: 200 },
    })
  })

  it('detaches surviving connector endpoints when deleting their target', () => {
    const bound: ConnectorObject = {
      ...connector,
      start: { kind: 'bound', targetId: note.id, anchor: { u: 1, v: 0.5 } },
    }
    const board = boardReducer(createInitialBoard(), {
      type: 'objects/added',
      objects: [note, bound],
    })
    const deleted = boardReducer(board, { type: 'objects/deleted', ids: [note.id] })

    expect(deleted.objects).toEqual([{
      ...bound,
      start: { kind: 'free', x: note.x + note.w, y: note.y + note.h / 2 },
    }])
    expect(board.objects).toHaveLength(2)
  })

  it('does not reassign existing frame members when deleting unrelated objects', () => {
    const overlappingFrame = { ...frame, id: 'frame-b', x: 10, y: 10 }
    const member = { ...note, frameId: frame.id }
    const board = {
      title: 'Board',
      objects: [frame, overlappingFrame, member, connector],
    }

    const deleted = boardReducer(board, { type: 'objects/deleted', ids: [connector.id] })

    expect(deleted.objects.find((object) => object.id === member.id)?.frameId).toBe(frame.id)
  })

  it('moves selected objects one layer while preserving their relative order', () => {
    const second = { ...note, id: 'note-b' }
    const third = { ...note, id: 'note-c' }
    const board = { ...createInitialBoard(), objects: [note, second, third] }
    const forward = boardReducer(board, {
      type: 'objects/layerChanged',
      ids: [note.id, third.id],
      direction: 'forward',
    })
    const backward = boardReducer(forward, {
      type: 'objects/layerChanged',
      ids: [note.id, third.id],
      direction: 'backward',
    })

    expect(forward.objects.map((object) => object.id)).toEqual(['note-b', 'note-a', 'note-c'])
    expect(backward.objects.map((object) => object.id)).toEqual(['note-a', 'note-c', 'note-b'])
  })

  it('adds a duplicated frame with its members without changing existing membership', () => {
    const original = boardReducer(
      boardReducer(createInitialBoard(), { type: 'object/added', object: frame }),
      { type: 'object/added', object: note },
    )
    const copiedFrame = { ...frame, id: 'frame-b', x: 24, y: 24 }
    const copiedNote = { ...note, id: 'note-b', x: 64, y: 84, frameId: copiedFrame.id }
    const duplicated = boardReducer(original, {
      type: 'objects/added',
      objects: [copiedFrame, copiedNote],
    })

    expect(duplicated.objects.find((object) => object.id === note.id)?.frameId).toBe(frame.id)
    expect(duplicated.objects.find((object) => object.id === copiedNote.id)?.frameId)
      .toBe(copiedFrame.id)
  })
})
