export const DEFAULT_BOARD_TITLE = 'Untitled board'

export const NOTE_WIDTH = 220
export const NOTE_HEIGHT = 160

export type NoteColor = 'butter'

export interface StickyNote {
  id: string
  x: number
  y: number
  width: number
  height: number
  text: string
  color: NoteColor
}

export interface BoardState {
  title: string
  notes: StickyNote[]
}

export type BoardAction =
  | { type: 'board/titleChanged'; title: string }
  | { type: 'board/reset' }
  | { type: 'note/added'; note: StickyNote }
  | { type: 'note/moved'; id: string; x: number; y: number }
  | { type: 'note/textChanged'; id: string; text: string }

export function createInitialBoard(): BoardState {
  return {
    title: DEFAULT_BOARD_TITLE,
    notes: [],
  }
}

export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case 'board/titleChanged':
      return { ...state, title: action.title }
    case 'board/reset':
      return createInitialBoard()
    case 'note/added':
      return { ...state, notes: [...state.notes, action.note] }
    case 'note/moved':
      return {
        ...state,
        notes: state.notes.map((note) =>
          note.id === action.id ? { ...note, x: action.x, y: action.y } : note,
        ),
      }
    case 'note/textChanged':
      return {
        ...state,
        notes: state.notes.map((note) =>
          note.id === action.id ? { ...note, text: action.text } : note,
        ),
      }
  }
}
