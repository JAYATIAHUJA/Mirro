import { createInitialBoard, type BoardState, type NoteColor } from './model'

const STORAGE_KEY = 'mirro.board.v1'

interface StoredBoard {
  version: 1
  board: BoardState
}

export interface BoardLoadResult {
  board: BoardState
  error: string | null
  hasStoredBoard: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isNoteColor(value: unknown): value is NoteColor {
  return value === 'butter'
}

function isBoardState(value: unknown): value is BoardState {
  if (!isRecord(value) || typeof value.title !== 'string' || !Array.isArray(value.notes)) {
    return false
  }

  const ids = new Set<string>()
  return value.notes.every((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      entry.id.length === 0 ||
      ids.has(entry.id) ||
      !Number.isFinite(entry.x) ||
      !Number.isFinite(entry.y) ||
      !Number.isFinite(entry.width) ||
      !Number.isFinite(entry.height) ||
      typeof entry.text !== 'string' ||
      !isNoteColor(entry.color)
    ) {
      return false
    }

    ids.add(entry.id)
    return true
  })
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown browser storage error.'
}

export function loadBoard(): BoardLoadResult {
  let stored: string | null
  try {
    stored = window.localStorage.getItem(STORAGE_KEY)
  } catch (error) {
    return {
      board: createInitialBoard(),
      error: `The saved board could not be read: ${describeError(error)}`,
      hasStoredBoard: false,
    }
  }

  if (stored === null) {
    return { board: createInitialBoard(), error: null, hasStoredBoard: false }
  }

  try {
    const parsed: unknown = JSON.parse(stored)
    if (
      !isRecord(parsed) ||
      parsed.version !== 1 ||
      !isBoardState(parsed.board)
    ) {
      return {
        board: createInitialBoard(),
        error: 'The saved board data has an unsupported or invalid format.',
        hasStoredBoard: true,
      }
    }

    return { board: parsed.board, error: null, hasStoredBoard: true }
  } catch (error) {
    return {
      board: createInitialBoard(),
      error: `The saved board could not be read: ${describeError(error)}`,
      hasStoredBoard: true,
    }
  }
}

export function saveBoard(board: BoardState): string | null {
  try {
    const stored: StoredBoard = { version: 1, board }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
    return null
  } catch (error) {
    return `Changes are not saved on this device: ${describeError(error)}`
  }
}

export function clearSavedBoard(): string | null {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
    return null
  } catch (error) {
    return `Saved board data could not be replaced: ${describeError(error)}`
  }
}
