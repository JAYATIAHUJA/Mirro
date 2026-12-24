import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSavedBoard, loadBoard, saveBoard } from './boardStorage'
import { createInitialBoard, type StickyNoteObject } from './model'
import { createSampleBoard } from './sampleBoard'

const storage = new Map<string, string>()
let indexedDB: IDBFactory

function installStorage() {
  storage.clear()
  indexedDB = new IDBFactory()
  vi.stubGlobal('window', {
    indexedDB,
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
  it('round-trips the versioned board in IndexedDB', async () => {
    installStorage()
    const board = { ...createInitialBoard(), title: 'Brainstorm' }

    await expect(saveBoard(board)).resolves.toBeUndefined()
    await expect(loadBoard()).resolves.toMatchObject({
      board,
      error: null,
      storageError: null,
      hasStoredBoard: true,
    })
  })

  it('restores a full board with every object type from a fresh storage read', async () => {
    installStorage()
    let nextId = 0
    const board = createSampleBoard(() => `stored-${++nextId}`, 'Saved example')

    await saveBoard(board)
    const restored = await loadBoard()

    expect(restored.board).toEqual(board)
    expect(restored.error).toBeNull()
    expect(restored.hasStoredBoard).toBe(true)
  })

  it('migrates valid localStorage v2 data only after writing it to IndexedDB', async () => {
    installStorage()
    const board = { ...createInitialBoard(), title: 'Design review' }
    storage.set('mirro.board.v2', JSON.stringify({ version: 2, board }))

    const result = await loadBoard()

    expect(result).toMatchObject({ board, error: null, storageError: null, hasStoredBoard: true })
    expect(storage.has('mirro.board.v2')).toBe(false)
    expect(await loadBoard()).toMatchObject({ board, hasStoredBoard: true })
  })

  it('migrates legacy sticky notes without changing their IDs or text', async () => {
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

    const result = await loadBoard()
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
    expect(storage.has('mirro.board.v1')).toBe(false)
    expect(await loadBoard()).toMatchObject({ board: result.board, hasStoredBoard: true })
  })

  it('does not silently replace unreadable legacy data or remove it when migration fails', async () => {
    installStorage()
    storage.set('mirro.board.v2', '{')

    const corrupt = await loadBoard()
    expect(corrupt.error).toContain('could not be read')
    expect(storage.get('mirro.board.v2')).toBe('{')

    storage.set('mirro.board.v2', JSON.stringify({
      version: 2,
      board: { ...createInitialBoard(), title: 'Keep me' },
    }))
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('database unavailable')
    })

    const failedMigration = await loadBoard()
    expect(failedMigration.board.title).toBe('Keep me')
    expect(failedMigration.storageError).toContain('IndexedDB is unavailable')
    expect(storage.has('mirro.board.v2')).toBe(true)
  })

  it('surfaces IndexedDB write failures', async () => {
    installStorage()
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('permission denied')
    })

    await expect(saveBoard(createInitialBoard())).rejects.toThrow('permission denied')
  })

  it('clears only Mirro board entries', async () => {
    installStorage()
    storage.set('mirro.board.v1', 'legacy')
    storage.set('mirro.board.v2', 'current')
    storage.set('another-app', 'keep')
    await saveBoard(createInitialBoard())

    await expect(clearSavedBoard()).resolves.toBeUndefined()
    expect(storage.has('mirro.board.v1')).toBe(false)
    expect(storage.has('mirro.board.v2')).toBe(false)
    expect(storage.get('another-app')).toBe('keep')
    expect(await loadBoard()).toMatchObject({ hasStoredBoard: false })
  })
})
