import { describe, expect, it } from 'vitest'
import { boardReducer, createInitialBoard, type StickyNote } from './model'

const note: StickyNote = {
  id: 'note-a',
  x: 12,
  y: -7,
  width: 220,
  height: 160,
  text: '',
  color: 'butter',
}

describe('boardReducer', () => {
  it('adds and moves notes without mutating earlier state', () => {
    const initial = createInitialBoard()
    const withNote = boardReducer(initial, { type: 'note/added', note })
    const moved = boardReducer(withNote, {
      type: 'note/moved',
      id: note.id,
      x: 80,
      y: 90,
    })

    expect(initial.notes).toHaveLength(0)
    expect(moved.notes[0]).toMatchObject({ id: note.id, x: 80, y: 90 })
  })

  it('updates the board title and note text', () => {
    const withTitle = boardReducer(createInitialBoard(), {
      type: 'board/titleChanged',
      title: 'Retro',
    })
    const withNote = boardReducer(withTitle, { type: 'note/added', note })
    const edited = boardReducer(withNote, {
      type: 'note/textChanged',
      id: note.id,
      text: 'Keep doing',
    })

    expect(edited.title).toBe('Retro')
    expect(edited.notes[0]?.text).toBe('Keep doing')
  })
})
