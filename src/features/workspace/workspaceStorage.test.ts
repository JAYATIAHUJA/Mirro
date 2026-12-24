import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveBoard } from '../board/boardStorage'
import { createSampleBoard } from '../board/sampleBoard'
import {
  initializeWorkspace, listWorkspaceBoards, createWorkspaceBoard, loadWorkspaceBoard,
  saveWorkspaceBoard, renameWorkspaceBoard, duplicateWorkspaceBoard, deleteWorkspaceBoard,
} from './workspaceStorage'

let factory: IDBFactory
const local = new Map<string, string>()
beforeEach(() => {
  factory = new IDBFactory()
  local.clear()
  vi.stubGlobal('window', { indexedDB: factory, localStorage: { getItem: (key: string) => local.get(key) ?? null } })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function sample() {
  let n = 0
  return createSampleBoard(() => `original-${++n}`, 'Previous project')
}

async function originalRecord() {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('mirro-local')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const request = database.transaction('boards').objectStore('boards').get('current')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally { database.close() }
}

describe('workspace migration', () => {
  it('concurrently imports the complete v3 board once and does not resurrect it after deletion', async () => {
    const board = sample()
    await saveBoard(board)
    const [first, second] = await Promise.all([initializeWorkspace(), initializeWorkspace()])
    expect(first.importedBoardId).toBeTruthy()
    expect(second).toEqual(first)
    expect(await listWorkspaceBoards()).toMatchObject([{ id: first.importedBoardId, title: board.title, objectCount: 11 }])
    expect((await loadWorkspaceBoard(first.importedBoardId!))?.board).toEqual(board)
    await deleteWorkspaceBoard(first.importedBoardId!)
    expect(await initializeWorkspace()).toEqual(first)
    expect(await listWorkspaceBoards()).toEqual([])
    expect(await originalRecord()).toEqual({ version: 3, board })
  })

  it('preserves the v2 localStorage source after importing it', async () => {
    const board = sample()
    const key = 'mirro.board.v2'
    const json = JSON.stringify({ version: 2, board })
    local.set(key, json)
    const imported = await initializeWorkspace()
    expect((await loadWorkspaceBoard(imported.importedBoardId!))?.board).toEqual(board)
    expect(local.get(key)).toBe(json)
  })

  it('preserves the v1 localStorage source after importing it', async () => {
    const note = { id: 'first-note', x: 20, y: 30, width: 50, height: 80, text: 'Keep me', color: 'butter' }
    const legacy = JSON.stringify({ version: 1, board: { title: 'Retro', notes: [note] } })
    local.set('mirro.board.v1', legacy)
    const older = await initializeWorkspace()
    expect((await loadWorkspaceBoard(older.importedBoardId!))?.board).toMatchObject({ title: 'Retro', objects: [{ id: note.id, text: note.text }] })
    expect(local.get('mirro.board.v1')).toBe(legacy)
  })

  it('reports unreadable data without creating a replacement or deleting the source', async () => {
    local.set('mirro.board.v2', '{')
    expect(await initializeWorkspace()).toMatchObject({ importedBoardId: null, warning: expect.stringContaining('untouched') })
    expect(await listWorkspaceBoards()).toEqual([])
    expect(local.get('mirro.board.v2')).toBe('{')
  })

  it('rolls back a failed marker write and retries without duplicating or modifying the source', async () => {
    const board = sample()
    await saveBoard(board)
    const add = IDBObjectStore.prototype.add
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'workspace') throw new Error('Interrupted migration')
      return add.apply(this, args)
    })
    await expect(initializeWorkspace()).rejects.toThrow('Interrupted migration')
    expect(await listWorkspaceBoards()).toEqual([])
    expect(await originalRecord()).toEqual({ version: 3, board })
    spy.mockRestore()
    expect((await initializeWorkspace()).importedBoardId).toBeTruthy()
    expect(await listWorkspaceBoards()).toHaveLength(1)
  })
})

describe('workspace documents', () => {
  it('creates, saves, renames and removes one board without affecting another', async () => {
    await initializeWorkspace()
    const a = await createWorkspaceBoard('First')
    const b = await createWorkspaceBoard('Second')
    expect(a.id).not.toBe(b.id)
    expect((await loadWorkspaceBoard(a.id))?.board.objects).toEqual([])
    const revision = await saveWorkspaceBoard(a.id, 0, sample())
    await renameWorkspaceBoard(a.id, 'Renamed')
    expect(await saveWorkspaceBoard(b.id, 0, { title: 'Second', objects: [] })).toBe(1)
    expect(await listWorkspaceBoards()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: a.id, title: 'Renamed', objectCount: 11, preview: expect.arrayContaining([expect.objectContaining({ type: 'sticky' })]), lastOpenedAt: expect.any(Number) }),
      expect.objectContaining({ id: b.id, title: 'Second', objectCount: 0, preview: [] }),
    ]))
    await expect(saveWorkspaceBoard(a.id, revision, sample())).rejects.toThrow('changed in another tab')
    await deleteWorkspaceBoard(a.id)
    await expect(saveWorkspaceBoard(a.id, revision + 1, sample())).rejects.toThrow('deleted')
    expect(await loadWorkspaceBoard(a.id)).toBeNull()
    expect((await loadWorkspaceBoard(b.id))?.board.title).toBe('Second')
  })

  it('duplicates the board without sharing IDs or losing connector or frame references', async () => {
    const source = await createWorkspaceBoard()
    const board = sample()
    await saveWorkspaceBoard(source.id, 0, board)
    const copy = await duplicateWorkspaceBoard(source.id)
    const document = await loadWorkspaceBoard(copy.id)
    const copied = document!.board
    expect(copy.id).not.toBe(source.id)
    expect(copied.title).toBe('Previous project (copy)')
    expect(copied.objects).toHaveLength(board.objects.length)
    const ids = new Map(board.objects.map((object, index) => [object.id, copied.objects[index]?.id]))
    expect(copied.objects.every(({ id }) => !ids.has(id))).toBe(true)
    board.objects.forEach((object, index) => {
      const clone = copied.objects[index]
      if (object.frameId) expect(clone?.frameId).toBe(ids.get(object.frameId))
      if (object.type === 'connector' && clone?.type === 'connector') {
        for (const key of ['start', 'end'] as const) {
          const endpoint = object[key]
          if (endpoint.kind === 'bound') expect(clone[key]).toEqual({ ...endpoint, targetId: ids.get(endpoint.targetId) })
          else expect(clone[key]).toEqual(endpoint)
        }
      }
    })
    await deleteWorkspaceBoard(copy.id)
    expect((await loadWorkspaceBoard(source.id))?.board).toEqual(board)
  })
})
