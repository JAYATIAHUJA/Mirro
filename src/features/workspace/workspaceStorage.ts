import { isBoardState, loadLocalBoard } from '../board/boardStorage'
import { cloneObjects } from '../board/boardOperations'
import { createInitialBoard, type BoardState } from '../board/model'
import { createBoardPreview, type PreviewShape } from './boardPreview'

export interface BoardMetadata {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  lastOpenedAt: number | null
  objectCount: number
  preview: PreviewShape[]
}

export interface BoardDocument {
  id: string
  version: 3
  revision: number
  board: BoardState
}

export interface WorkspaceMigration {
  importedBoardId: string | null
  warning: string | null
}

const META = 'boardMetadata'
const DOCS = 'boardDocuments'
const WORKSPACE = 'workspace'
const LEGACY = 'boards'
const MIGRATION_KEY = 'singleBoardMigration'
const documents = [META, DOCS]

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open('mirro-local', 2)
    let blocked = false
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(LEGACY)) db.createObjectStore(LEGACY)
      db.createObjectStore(META, { keyPath: 'id' })
      db.createObjectStore(DOCS, { keyPath: 'id' })
      db.createObjectStore(WORKSPACE)
    }
    req.onblocked = () => {
      blocked = true
      reject(new Error('Close other Mirro tabs and try again to upgrade local storage.'))
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      if (blocked) { db.close(); return }
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function transaction<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await openDatabase()
  try {
    const tx = db.transaction(stores, mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('Local storage transaction was cancelled.'))
    })
    try {
      const [value] = await Promise.all([work(tx), done])
      return value
    } catch (error) {
      try { tx.abort() } catch { /* already finished */ }
      await done.catch(() => {})
      throw error
    }
  } finally {
    db.close()
  }
}

function metadataFor(id: string, board: BoardState, now: number): BoardMetadata {
  return {
    id, title: board.title, createdAt: now, updatedAt: now, lastOpenedAt: null,
    objectCount: board.objects.length, preview: createBoardPreview(board),
  }
}

async function insertBoard(tx: IDBTransaction, board: BoardState): Promise<BoardMetadata> {
  const id = crypto.randomUUID()
  const metadata = metadataFor(id, board, Date.now())
  await Promise.all([
    resultOf(tx.objectStore(META).add(metadata)),
    resultOf(tx.objectStore(DOCS).add({ id, version: 3, revision: 0, board } satisfies BoardDocument)),
  ])
  return metadata
}

export function initializeWorkspace(): Promise<WorkspaceMigration> {
  return transaction([LEGACY, WORKSPACE, ...documents], 'readwrite', async (tx) => {
    const workspace = tx.objectStore(WORKSPACE)
    const previous = await resultOf(workspace.get(MIGRATION_KEY)) as WorkspaceMigration | undefined
    if (previous) return previous
    const source: unknown = await resultOf(tx.objectStore(LEGACY).get('current'))
    let board: BoardState | undefined
    if (source !== undefined) {
      const saved = source as Partial<BoardDocument> | null
      if (saved?.version !== 3 || !isBoardState(saved.board)) {
        return { importedBoardId: null, warning: 'The previous board could not be read. Its original data is still on this device.' }
      }
      board = saved.board
    } else {
      const legacy = loadLocalBoard()
      if (legacy?.error || legacy?.storageError) {
        return { importedBoardId: null, warning: `${legacy.error ?? legacy.storageError} Any original data was left untouched.` }
      }
      if (legacy?.hasStoredBoard && isBoardState(legacy.board)) board = legacy.board
      else if (legacy?.hasStoredBoard) return { importedBoardId: null, warning: 'The previous board did not pass validation. Its original data is untouched.' }
    }
    const metadata = board ? await insertBoard(tx, board) : null
    const marker: WorkspaceMigration = { importedBoardId: metadata?.id ?? null, warning: null }
    await resultOf(workspace.add(marker, MIGRATION_KEY))
    return marker
  })
}

export function listWorkspaceBoards(): Promise<BoardMetadata[]> {
  return transaction([META], 'readonly', async (tx) => resultOf(tx.objectStore(META).getAll()))
}

export function createWorkspaceBoard(title = 'Untitled board'): Promise<BoardMetadata> {
  return transaction(documents, 'readwrite', (tx) => insertBoard(tx, { ...createInitialBoard(), title: boardTitle(title) }))
}

function boardTitle(title: string): string {
  return title.trim().slice(0, 80) || 'Untitled board'
}

function readDocument(tx: IDBTransaction, id: string): Promise<BoardDocument | undefined> {
  return resultOf(tx.objectStore(DOCS).get(id))
}

export function loadWorkspaceBoard(id: string): Promise<BoardDocument | null> {
  return transaction(documents, 'readwrite', async (tx) => {
    const [document, metadata] = await Promise.all([
      readDocument(tx, id), resultOf(tx.objectStore(META).get(id)) as Promise<BoardMetadata | undefined>,
    ])
    if (!document && !metadata) return null
    if (!document || !metadata || document.version !== 3 || !Number.isSafeInteger(document.revision) || !isBoardState(document.board)) {
      throw new Error('This board could not be read. Its saved data is unchanged.')
    }
    await resultOf(tx.objectStore(META).put({ ...metadata, lastOpenedAt: Date.now() }))
    return document
  })
}

async function updateBoard(tx: IDBTransaction, document: BoardDocument, board: BoardState, refreshPreview: boolean) {
  const metadata: BoardMetadata | undefined = await resultOf(tx.objectStore(META).get(document.id))
  if (!metadata) throw new Error('This board no longer exists.')
  const revision = document.revision + 1
  await Promise.all([
    resultOf(tx.objectStore(DOCS).put({ ...document, revision, board })),
    resultOf(tx.objectStore(META).put({
      ...metadata, title: board.title, updatedAt: Date.now(), objectCount: board.objects.length,
      preview: refreshPreview ? createBoardPreview(board) : metadata.preview,
    })),
  ])
  return revision
}

export function saveWorkspaceBoard(id: string, expectedRevision: number, board: BoardState): Promise<number> {
  return transaction(documents, 'readwrite', async (tx) => {
    const current = await readDocument(tx, id)
    if (!current) throw new Error('This board was deleted. It was not recreated.')
    if (current.revision !== expectedRevision) throw new Error('This board changed in another tab. Your edits did not overwrite it.')
    return updateBoard(tx, current, board, true)
  })
}

export function renameWorkspaceBoard(id: string, title: string): Promise<number> {
  return transaction(documents, 'readwrite', async (tx) => {
    const current = await readDocument(tx, id)
    if (!current || !isBoardState(current.board)) throw new Error('This board could not be renamed.')
    const name = boardTitle(title)
    if (name === current.board.title) return current.revision
    return updateBoard(tx, current, { ...current.board, title: name }, false)
  })
}

export function duplicateWorkspaceBoard(id: string): Promise<BoardMetadata> {
  return transaction(documents, 'readwrite', async (tx) => {
    const current = await readDocument(tx, id)
    if (!current || !isBoardState(current.board)) throw new Error('This board could not be duplicated.')
    return insertBoard(tx, {
      title: `${current.board.title.slice(0, 73)} (copy)`,
      objects: cloneObjects(current.board, current.board.objects, 0),
    })
  })
}

export function deleteWorkspaceBoard(id: string): Promise<void> {
  return transaction(documents, 'readwrite', async (tx) => {
    await Promise.all([resultOf(tx.objectStore(META).delete(id)), resultOf(tx.objectStore(DOCS).delete(id))])
  })
}
