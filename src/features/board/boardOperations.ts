import {
  getMovementIds,
  type BoardState,
  type CanvasObject,
  type ConnectorEndpoint,
} from './model'
import { getConnectorPoints, type WorldPoint } from './geometry'

export interface BoardClipboard {
  objects: CanvasObject[]
  connectorPoints: Map<string, [WorldPoint, WorldPoint]>
  pasteCount: number
}

export function getClipboardSelection(board: BoardState, selectedIds: string[]): CanvasObject[] {
  const ids = new Set(getMovementIds(board, selectedIds))
  return board.objects.filter((object) => ids.has(object.id))
}

export function createClipboard(board: BoardState, selectedIds: string[]): BoardClipboard | null {
  const objects = getClipboardSelection(board, selectedIds)
  if (objects.length === 0) return null
  const connectorPoints = new Map(
    objects
      .filter((object) => object.type === 'connector')
      .map((object) => [object.id, getConnectorPoints(object, board.objects)] as const),
  )
  return { objects, connectorPoints, pasteCount: 0 }
}

export function cloneClipboard(
  board: BoardState,
  clipboard: BoardClipboard,
  offset: number,
  createId?: () => string,
): CanvasObject[] {
  const clones = cloneObjects(board, clipboard.objects, offset, createId)
  const validIds = new Set([
    ...board.objects.map((object) => object.id),
    ...clones.map((object) => object.id),
  ])
  return clones.map((object, index) => {
    if (object.type !== 'connector') return object
    const source = clipboard.objects[index]
    if (!source || source.type !== 'connector') return object
    const points = clipboard.connectorPoints.get(source.id)
    if (!points) return object
    const repair = (endpoint: ConnectorEndpoint, endpointIndex: 0 | 1): ConnectorEndpoint => {
      if (endpoint.kind !== 'bound' || validIds.has(endpoint.targetId)) return endpoint
      const point = points[endpointIndex]
      return { kind: 'free', x: point.x + offset, y: point.y + offset }
    }
    return {
      ...object,
      start: repair(object.start, 0),
      end: repair(object.end, 1),
    }
  })
}

export function cloneObjects(
  board: BoardState,
  sourceObjects: CanvasObject[],
  offset: number,
  createId: () => string = () => crypto.randomUUID(),
): CanvasObject[] {
  const usedIds = new Set(board.objects.map((object) => object.id))
  const idMap = new Map<string, string>()

  for (const object of sourceObjects) {
    let id = createId()
    while (usedIds.has(id)) id = createId()
    usedIds.add(id)
    idMap.set(object.id, id)
  }

  const cloneEndpoint = (endpoint: ConnectorEndpoint): ConnectorEndpoint => {
    if (endpoint.kind === 'free') {
      return { kind: 'free', x: endpoint.x + offset, y: endpoint.y + offset }
    }
    return {
      kind: 'bound',
      targetId: idMap.get(endpoint.targetId) ?? endpoint.targetId,
      anchor: { ...endpoint.anchor },
    }
  }

  return sourceObjects.map((object) => {
    const frameId = object.frameId
    const clonedFrameId = frameId ? idMap.get(frameId) ?? frameId : undefined
    if (object.type === 'frame') {
      return {
        ...object,
        id: idMap.get(object.id)!,
        x: object.x + offset,
        y: object.y + offset,
      }
    }
    if (object.type === 'connector') {
      return {
        ...object,
        id: idMap.get(object.id)!,
        ...(clonedFrameId ? { frameId: clonedFrameId } : {}),
        start: cloneEndpoint(object.start),
        end: cloneEndpoint(object.end),
      }
    }
    return {
      ...object,
      id: idMap.get(object.id)!,
      x: object.x + offset,
      y: object.y + offset,
      ...(clonedFrameId ? { frameId: clonedFrameId } : {}),
    }
  })
}
