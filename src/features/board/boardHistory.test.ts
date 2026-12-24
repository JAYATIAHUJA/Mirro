import { describe, expect, it } from 'vitest'
import { boardHistoryReducer, createBoardHistory, MAX_HISTORY_ENTRIES } from './boardHistory'
import { createInitialBoard } from './model'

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
})
