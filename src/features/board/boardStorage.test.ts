import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSavedBoard, loadBoard, saveBoard } from './boardStorage'
import { createInitialBoard, type StickyNoteObject } from './model'

const storage = new Map<string, string>()

function installStorage(setItem: (key: string, value: string) => void = (key, value) => storage.set(key, value)) {
  storage.clear()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem,
      removeItem: (key: string) => storage.delete(key),
    },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  storage.clear()
})

describe('board storage', () => {
  it('round-trips the versioned object model', () => {
    installStorage()
    const board = { ...createInitialBoard(), title: 'Brainstorm' }

    expect(saveBoard(board)).toBeNull()
    expect(loadBoard()).toEqual({
      board,
      error: null,
      storageError: null,
      hasStoredBoard: true,
    })
  })

  it('migrates legacy sticky notes without changing their IDs or text', () => {
    installStorage()
    const legacy = {
      version: 1,
      board: {
        title: 'Retro',
        notes: [{
          id: 'legacy-note',
          x: 12,
          y: 24,
          width: 220,
          height: 160,
          text: 'Keep',
          color: 'butter',
        }],
      },
    }
    storage.set('mirro.board.v1', JSON.stringify(legacy))

    const result = loadBoard()
    const migrated = result.board.objects[0] as StickyNoteObject | undefined

    expect(result.error).toBeNull()
    expect(result.storageError).toBeNull()
    expect(migrated).toMatchObject({
      id: 'legacy-note',
      type: 'sticky',
      x: 12,
      y: 24,
      w: 220,
      h: 160,
      text: 'Keep',
    })
    expect(storage.has('mirro.board.v2')).toBe(true)
    expect(storage.has('mirro.board.v1')).toBe(true)
  })

  it('does not silently replace unreadable current data', () => {
    installStorage()
    storage.set('mirro.board.v2', '{')

    const result = loadBoard()

    expect(result.error).toContain('could not be read')
    expect(storage.get('mirro.board.v2')).toBe('{')
  })

  it('surfaces local storage write failures', () => {
    installStorage(() => {
      throw new Error('quota exceeded')
    })

    expect(saveBoard(createInitialBoard())).toContain('quota exceeded')
  })

  it('clears only Mirro board entries', () => {
    installStorage()
    storage.set('mirro.board.v1', 'legacy')
    storage.set('mirro.board.v2', 'current')
    storage.set('another-app', 'keep')

    expect(clearSavedBoard()).toBeNull()
    expect(storage.has('mirro.board.v1')).toBe(false)
    expect(storage.has('mirro.board.v2')).toBe(false)
    expect(storage.get('another-app')).toBe('keep')
  })
})
