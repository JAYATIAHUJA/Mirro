import { boardReducer, type BoardAction, type BoardState } from './model'

export const MAX_HISTORY_ENTRIES = 50

export interface BoardHistory {
  past: BoardState[]
  present: BoardState
  future: BoardState[]
  group: string | null
}

export type BoardHistoryAction =
  | { type: 'board/edited'; actions: BoardAction[]; group?: string }
  | { type: 'history/undo' }
  | { type: 'history/redo' }
  | { type: 'history/closeGroup' }
  | { type: 'history/loaded'; board: BoardState }

export function createBoardHistory(board: BoardState): BoardHistory {
  return { past: [], present: board, future: [], group: null }
}

export function boardHistoryReducer(
  history: BoardHistory,
  action: BoardHistoryAction,
): BoardHistory {
  switch (action.type) {
    case 'board/edited': {
      if (action.actions.length === 0) return history
      const present = action.actions.reduce(boardReducer, history.present)
      if (present === history.present) return history

      const isContinuation = action.group !== undefined && action.group === history.group
      const past = isContinuation
        ? history.past
        : [...history.past, history.present].slice(-MAX_HISTORY_ENTRIES)
      return {
        past,
        present,
        future: [],
        group: action.group ?? null,
      }
    }
    case 'history/undo': {
      const previous = history.past[history.past.length - 1]
      if (!previous) return history
      return {
        past: history.past.slice(0, -1),
        present: previous,
        future: [history.present, ...history.future],
        group: null,
      }
    }
    case 'history/redo': {
      const next = history.future[0]
      if (!next) return history
      return {
        past: [...history.past, history.present].slice(-MAX_HISTORY_ENTRIES),
        present: next,
        future: history.future.slice(1),
        group: null,
      }
    }
    case 'history/closeGroup':
      return history.group === null ? history : { ...history, group: null }
    case 'history/loaded':
      return createBoardHistory(action.board)
  }
}
