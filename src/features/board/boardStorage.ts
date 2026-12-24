import {
  createInitialBoard,
  isBoxObject as isBoxCanvasObject,
  type BoardState,
  type CanvasObject,
} from './model'

const STORAGE_KEY = 'mirro.board.v2'
const LEGACY_STORAGE_KEY = 'mirro.board.v1'

interface StoredBoard {
  version: 2
  board: BoardState
}

interface LegacyBoard {
  title: string
  notes: {
    id: string
    x: number
    y: number
    width: number
    height: number
    text: string
    color: 'butter'
  }[]
}

export interface BoardLoadResult {
  board: BoardState
  error: string | null
  storageError: string | null
  hasStoredBoard: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
}

function isTextAlign(value: unknown): value is 'left' | 'center' | 'right' {
  return value === 'left' || value === 'center' || value === 'right'
}

function hasBoxGeometry(value: Record<string, unknown>): boolean {
  return (
    value.type !== 'connector' &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.w) &&
    isFiniteNumber(value.h) &&
    value.w >= 1 &&
    value.h >= 1 &&
    (value.frameId === undefined || typeof value.frameId === 'string')
  )
}

function isEndpoint(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value.kind === 'free') return isFiniteNumber(value.x) && isFiniteNumber(value.y)
  return (
    value.kind === 'bound' &&
    typeof value.targetId === 'string' &&
    isRecord(value.anchor) &&
    isFiniteNumber(value.anchor.u) &&
    isFiniteNumber(value.anchor.v) &&
    value.anchor.u >= 0 &&
    value.anchor.u <= 1 &&
    value.anchor.v >= 0 &&
    value.anchor.v <= 1
  )
}

function isCanvasObject(value: unknown): value is CanvasObject {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    value.id.length === 0 ||
    typeof value.text !== 'string'
  ) {
    return false
  }

  if (value.type === 'connector') {
    return (
      isEndpoint(value.start) &&
      isEndpoint(value.end) &&
      isColor(value.stroke) &&
      isFiniteNumber(value.strokeWidth) &&
      value.strokeWidth > 0 &&
      (value.arrowHead === 'none' || value.arrowHead === 'end') &&
      (value.frameId === undefined || typeof value.frameId === 'string')
    )
  }

  if (
    value.type !== 'sticky' &&
    value.type !== 'rectangle' &&
    value.type !== 'ellipse' &&
    value.type !== 'text' &&
    value.type !== 'frame'
  ) {
    return false
  }

  if (
    !hasBoxGeometry(value) ||
    !isColor(value.textColor) ||
    !isFiniteNumber(value.fontSize) ||
    value.fontSize < 6 ||
    value.fontSize > 128 ||
    !isTextAlign(value.textAlign)
  ) {
    return false
  }

  if (value.type === 'frame' && value.frameId !== undefined) return false
  if (value.type === 'text') return true

  return (
    isColor(value.fill) &&
    isColor(value.stroke) &&
    isFiniteNumber(value.strokeWidth) &&
    value.strokeWidth > 0
  )
}

function anchorIsOnTarget(target: CanvasObject, anchor: { u: number; v: number }): boolean {
  if (!isBoxCanvasObject(target)) return false
  if (target.type === 'ellipse') {
    const ellipseDistance = ((anchor.u - 0.5) ** 2) / 0.25 + ((anchor.v - 0.5) ** 2) / 0.25
    return Math.abs(ellipseDistance - 1) < 0.002
  }
  return anchor.u === 0 || anchor.u === 1 || anchor.v === 0 || anchor.v === 1
}

function isBoardState(value: unknown): value is BoardState {
  if (!isRecord(value) || typeof value.title !== 'string' || !Array.isArray(value.objects)) {
    return false
  }

  const ids = new Set<string>()
  for (const object of value.objects) {
    if (!isCanvasObject(object) || ids.has(object.id)) return false
    ids.add(object.id)
  }

  const objects = value.objects as CanvasObject[]
  const frames = new Set(
    objects.filter((object) => object.type === 'frame').map((frame) => frame.id),
  )

  return objects.every((object) => {
    if (isBoxCanvasObject(object)) {
      return object.type === 'frame' || object.frameId === undefined || frames.has(object.frameId)
    }

    return (
      (object.frameId === undefined || frames.has(object.frameId)) &&
      [object.start, object.end].every((endpoint) => {
        if (endpoint.kind === 'free') return true
        const target = objects.find((candidate) => candidate.id === endpoint.targetId)
        return target !== undefined && anchorIsOnTarget(target, endpoint.anchor)
      })
    )
  })
}

function isLegacyBoard(value: unknown): value is LegacyBoard {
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
      !isFiniteNumber(entry.x) ||
      !isFiniteNumber(entry.y) ||
      !isFiniteNumber(entry.width) ||
      !isFiniteNumber(entry.height) ||
      typeof entry.text !== 'string' ||
      entry.color !== 'butter'
    ) {
      return false
    }
    ids.add(entry.id)
    return true
  })
}

function migrateLegacyBoard(legacy: LegacyBoard): BoardState {
  return {
    title: legacy.title,
    objects: legacy.notes.map((note) => ({
      id: note.id,
      type: 'sticky',
      x: note.x,
      y: note.y,
      w: note.width,
      h: note.height,
      text: note.text,
      fill: '#f6e8b6',
      stroke: '#e5d7a8',
      strokeWidth: 1,
      textColor: '#38362e',
      fontSize: 15,
      textAlign: 'left',
    })),
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown browser storage error.'
}

function loadFailure(message: string, hasStoredBoard: boolean): BoardLoadResult {
  return {
    board: createInitialBoard(),
    error: message,
    storageError: message,
    hasStoredBoard,
  }
}

export function loadBoard(): BoardLoadResult {
  let current: string | null
  let legacy: string | null
  try {
    current = window.localStorage.getItem(STORAGE_KEY)
    legacy = current === null ? window.localStorage.getItem(LEGACY_STORAGE_KEY) : null
  } catch (error) {
    return {
      board: createInitialBoard(),
      error: null,
      storageError: `Browser storage is unavailable: ${describeError(error)}`,
      hasStoredBoard: false,
    }
  }

  if (current !== null) {
    try {
      const parsed: unknown = JSON.parse(current)
      if (
        !isRecord(parsed) ||
        parsed.version !== 2 ||
        !isBoardState(parsed.board)
      ) {
        return loadFailure('The saved board data has an unsupported or invalid format.', true)
      }
      return { board: parsed.board, error: null, storageError: null, hasStoredBoard: true }
    } catch (error) {
      return loadFailure(`The saved board could not be read: ${describeError(error)}`, true)
    }
  }

  if (legacy === null) {
    return { board: createInitialBoard(), error: null, storageError: null, hasStoredBoard: false }
  }

  try {
    const parsed: unknown = JSON.parse(legacy)
    if (!isRecord(parsed) || parsed.version !== 1 || !isLegacyBoard(parsed.board)) {
      return loadFailure('The previous saved board has an unsupported or invalid format.', true)
    }

    const board = migrateLegacyBoard(parsed.board)
    return {
      board,
      error: null,
      storageError: saveBoard(board),
      hasStoredBoard: true,
    }
  } catch (error) {
    return loadFailure(`The previous saved board could not be read: ${describeError(error)}`, true)
  }
}

export function saveBoard(board: BoardState): string | null {
  try {
    const stored: StoredBoard = { version: 2, board }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
    return null
  } catch (error) {
    return `Changes are not saved on this device: ${describeError(error)}`
  }
}

export function clearSavedBoard(): string | null {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
    return null
  } catch (error) {
    return `Saved board data could not be replaced: ${describeError(error)}`
  }
}
