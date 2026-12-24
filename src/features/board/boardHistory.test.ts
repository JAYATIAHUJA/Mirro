import { describe, expect, it } from 'vitest'
import { boardHistoryReducer, createBoardHistory, MAX_HISTORY_ENTRIES } from './boardHistory'
import { createInitialBoard, type StickyNoteObject } from './model'

const note: StickyNoteObject = {
  id: 'history-note',
  type: 'sticky',
  x: 10,
  y: 20,
  w: 100,
  h: 80,
  text: 'Start',
  fill: '#f6e8b6',
  stroke: '#e5d7a8',
  strokeWidth: 1,
  textColor: '#28272e',
  fontSize: 15,
  textAlign: 'left',
}

describe('board history', () => {
  it('groups continuous edits into one undo step and clears redo after a new edit', () => {
    let history = createBoardHistory(createInitialBoard())
    history = boardHistoryReducer(history, {
      type: 'board/edited',
      group: 'title',
      actions: [{ type: 'board/titleChanged', title: 'B' }],
    })
    history = boardHistoryReducer(history, {
      type: 'board/edited',
      group: 'title',
      actions: [{ type: 'board/titleChanged', title: 'Brainstorm' }],
    })

    expect(history.past).toHaveLength(1)
    history = boardHistoryReducer(history, { type: 'history/undo' })
    expect(history.present.title).toBe('Untitled board')
    history = boardHistoryReducer(history, { type: 'history/redo' })
    expect(history.present.title).toBe('Brainstorm')

    history = boardHistoryReducer(history, { type: 'history/undo' })
    history = boardHistoryReducer(history, {
      type: 'board/edited',
      actions: [{ type: 'board/titleChanged', title: 'Retro' }],
    })
    expect(history.future).toHaveLength(0)
    expect(history.present.title).toBe('Retro')
  })

  it('limits stored snapshots and keeps viewport state out of the history model', () => {
    let history = createBoardHistory(createInitialBoard())
    for (let index = 0; index <= MAX_HISTORY_ENTRIES + 2; index += 1) {
      history = boardHistoryReducer(history, {
        type: 'board/edited',
        actions: [{ type: 'board/titleChanged', title: `Board ${index}` }],
      })
    }

    expect(history.past).toHaveLength(MAX_HISTORY_ENTRIES)
    expect(history).not.toHaveProperty('viewport')
  })

  it('groups resize updates and restores creation, movement, and text edits with undo and redo', () => {
    let history = createBoardHistory(createInitialBoard())
    history = boardHistoryReducer(history, {
      type: 'board/edited',
      actions: [{ type: 'object/added', object: note }],
    })
    history = boardHistoryReducer(history, {
      type: 'board/edited',
      group: `resize:${note.id}`,
      actions: [{ type: 'object/geometryChanged', id: note.id, x: 10, y: 20, w: 120, h: 90 }],
    })
    history = boardHistoryReducer(history, {
      type: 'board/edited',
      group: `resize:${note.id}`,
      actions: [{ type: 'object/geometryChanged', id: note.id, x: 14, y: 24, w: 130, h: 100 }],
    })
    history = boardHistoryReducer(history, { type: 'history/closeGroup' })
    history = boardHistoryReducer(history, {
      type: 'board/edited',
      actions: [{ type: 'object/textChanged', id: note.id, text: 'Updated' }],
    })

    history = boardHistoryReducer(history, { type: 'history/undo' })
    expect(history.present.objects[0]).toMatchObject({ text: 'Start', x: 14, y: 24, w: 130, h: 100 })
    history = boardHistoryReducer(history, { type: 'history/undo' })
    expect(history.present.objects[0]).toMatchObject({ x: note.x, y: note.y, w: note.w, h: note.h })
    history = boardHistoryReducer(history, { type: 'history/undo' })
    expect(history.present.objects).toEqual([])

    history = boardHistoryReducer(history, { type: 'history/redo' })
    history = boardHistoryReducer(history, { type: 'history/redo' })
    history = boardHistoryReducer(history, { type: 'history/redo' })
    expect(history.present.objects[0]).toMatchObject({
      id: note.id,
      text: 'Updated',
      x: 14,
      y: 24,
      w: 130,
      h: 100,
    })
  })
})
