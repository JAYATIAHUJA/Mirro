import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSavedBoard, loadBoard, saveBoard } from './boardStorage'
import { createInitialBoard } from './model'

const storage = new Map<string, string>()

function installStorage() {
  storage.clear()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  storage.clear()
})

describe('board storage', () => {
  it('round-trips the board with a versioned payload', () => {
    installStorage()
    const board = { ...createInitialBoard(), title: 'Brainstorm' }

    expect(saveBoard(board)).toBeNull()
    expect(loadBoard()).toEqual({ board, error: null, hasStoredBoard: true })
  })

  it('does not silently replace an unreadable saved board', () => {
    installStorage()
    storage.set('mirro.board.v1', '{')

    const result = loadBoard()

    expect(result.error).toContain('could not be read')
    expect(result.hasStoredBoard).toBe(true)
    expect(storage.get('mirro.board.v1')).toBe('{')
  })

  it('clears only the Mirro board entry', () => {
    installStorage()
    storage.set('mirro.board.v1', 'board')
    storage.set('another-app', 'keep')

    expect(clearSavedBoard()).toBeNull()
    expect(storage.has('mirro.board.v1')).toBe(false)
    expect(storage.get('another-app')).toBe('keep')
  })
})
