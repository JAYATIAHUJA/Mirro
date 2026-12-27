export const DEFAULT_BOARD_TITLE = 'Untitled board'
export const FRAME_HEADER_HEIGHT = 34
export const FRAME_CONTENT_INSET = 14
export const MIN_OBJECT_SIZE = 24

export type TextAlign = 'left' | 'center' | 'right'
export type ArrowHead = 'none' | 'end'
export type StrokeStyle = 'solid' | 'dashed' | 'dotted'
export type ConnectorRouting = 'straight' | 'elbow' | 'curved'
export type ShapeKind =
  | 'rectangle' | 'rounded' | 'pill' | 'diamond' | 'triangle' | 'hexagon'
  | 'parallelogram' | 'cylinder' | 'document' | 'star' | 'arrow' | 'speech'

export const COLOR_SWATCHES = [
  { name: 'Butter', value: '#f6e8b6' },
  { name: 'Blush', value: '#f2d1c9' },
  { name: 'Lavender', value: '#ddd8f2' },
  { name: 'Sage', value: '#d8e6d6' },
  { name: 'Sky', value: '#d2e5ef' },
  { name: 'Paper', value: '#fffefa' },
  { name: 'Apricot', value: '#fbd3a6' },
  { name: 'Coral', value: '#f4a9a0' },
  { name: 'Mint', value: '#b9e4cf' },
  { name: 'Ocean', value: '#aacdf0' },
  { name: 'Violet', value: '#cbbcf6' },
  { name: 'Stone', value: '#e4e1dc' },
] as const

export const TEXT_COLORS = [
  { name: 'Graphite', value: '#28272e' },
  { name: 'Slate', value: '#696774' },
  { name: 'Iris', value: '#5953c8' },
  { name: 'Clay', value: '#8c4f45' },
  { name: 'Red', value: '#c2453b' },
  { name: 'Amber', value: '#b26b00' },
  { name: 'Green', value: '#2f7d4f' },
  { name: 'Blue', value: '#2f64c2' },
  { name: 'Silver', value: '#b9b5c2' },
  { name: 'White', value: '#ffffff' },
] as const

export interface CanvasObjectBase {
  id: string
  text: string
  /** Stacking order on shared boards, where object storage is unordered. */
  z?: number
}

export interface BoxObjectBase extends CanvasObjectBase {
  x: number
  y: number
  w: number
  h: number
  frameId?: string
}

export interface TextStyle {
  textColor: string
  fontSize: number
  textAlign: TextAlign
}

export interface FillStyle {
  fill: string
  stroke: string
  strokeWidth: number
  strokeStyle?: StrokeStyle
}

export interface StickyNoteObject extends BoxObjectBase, TextStyle, FillStyle {
  type: 'sticky'
}

export interface RectangleObject extends BoxObjectBase, TextStyle, FillStyle {
  type: 'rectangle'
  /** Outline drawn inside the box; absent means a plain rectangle. */
  shape?: ShapeKind
}

export interface EllipseObject extends BoxObjectBase, TextStyle, FillStyle {
  type: 'ellipse'
}

export interface TextObject extends BoxObjectBase, TextStyle {
  type: 'text'
}

export interface FrameObject extends BoxObjectBase, TextStyle, FillStyle {
  type: 'frame'
  frameId?: never
}

export interface FreeEndpoint {
  kind: 'free'
  x: number
  y: number
}

export interface BoundEndpoint {
  kind: 'bound'
  targetId: string
  anchor: { u: number; v: number }
}

export type ConnectorEndpoint = FreeEndpoint | BoundEndpoint

export interface ConnectorObject extends CanvasObjectBase {
  type: 'connector'
  frameId?: string
  start: ConnectorEndpoint
  end: ConnectorEndpoint
  stroke: string
  strokeWidth: number
  strokeStyle?: StrokeStyle
  arrowHead: ArrowHead
  /** Absent means straight, which is how connectors were drawn before routing existed. */
  routing?: ConnectorRouting
}

export type BoxObject =
  | StickyNoteObject
  | RectangleObject
  | EllipseObject
  | TextObject
  | FrameObject

export type CanvasObject = BoxObject | ConnectorObject

export interface BoardState {
  title: string
  objects: CanvasObject[]
}

export interface ObjectStylePatch {
  fill?: string
  stroke?: string
  strokeWidth?: number
  textColor?: string
  fontSize?: number
  textAlign?: TextAlign
  arrowHead?: ArrowHead
  strokeStyle?: StrokeStyle
  shape?: ShapeKind
  routing?: ConnectorRouting
}

export type BoardAction =
  | { type: 'board/titleChanged'; title: string }
  | { type: 'board/reset' }
  | { type: 'object/added'; object: CanvasObject }
  | { type: 'objects/added'; objects: CanvasObject[] }
  | { type: 'objects/deleted'; ids: string[] }
  | { type: 'objects/layerChanged'; ids: string[]; direction: 'forward' | 'backward' }
  | { type: 'object/textChanged'; id: string; text: string }
  | { type: 'object/geometryChanged'; id: string; x: number; y: number; w: number; h: number }
  | { type: 'object/styleChanged'; id: string; style: ObjectStylePatch }
  | {
      type: 'connector/endpointChanged'
      id: string
      endpointName: 'start' | 'end'
      endpoint: ConnectorEndpoint
    }
  | { type: 'objects/moved'; ids: string[]; dx: number; dy: number }

export function isBoxObject(object: CanvasObject): object is BoxObject {
  return object.type !== 'connector'
}

export function createInitialBoard(): BoardState {
  return {
    title: DEFAULT_BOARD_TITLE,
    objects: [],
  }
}

export function getMovementIds(board: BoardState, selectedIds: string[]): string[] {
  const ids = new Set(selectedIds)
  for (const object of board.objects) {
    if (object.type === 'frame' && ids.has(object.id)) {
      for (const child of board.objects) {
        if (child.type !== 'frame' && child.frameId === object.id) {
          ids.add(child.id)
        }
      }
    }
  }
  return [...ids]
}

export function getFrameContentBounds(frame: FrameObject): {
  x: number
  y: number
  w: number
  h: number
} {
  return {
    x: frame.x + FRAME_CONTENT_INSET,
    y: frame.y + FRAME_HEADER_HEIGHT,
    w: Math.max(0, frame.w - FRAME_CONTENT_INSET * 2),
    h: Math.max(0, frame.h - FRAME_HEADER_HEIGHT - FRAME_CONTENT_INSET),
  }
}

function frameContentContains(frame: FrameObject, object: BoxObjectBase): boolean {
  const bounds = getFrameContentBounds(frame)
  return (
    object.x >= bounds.x &&
    object.y >= bounds.y &&
    object.x + object.w <= bounds.x + bounds.w &&
    object.y + object.h <= bounds.y + bounds.h
  )
}

export type EndpointTargets = CanvasObject[] | ReadonlyMap<string, BoxObject>

export function getConnectorEndpointPoint(
  endpoint: ConnectorEndpoint,
  objects: EndpointTargets,
): { x: number; y: number } {
  if (endpoint.kind === 'free') return { x: endpoint.x, y: endpoint.y }

  const target = Array.isArray(objects)
    ? objects.find((object): object is BoxObject => object.id === endpoint.targetId && isBoxObject(object))
    : objects.get(endpoint.targetId)
  if (!target) throw new Error(`Connector target ${endpoint.targetId} does not exist.`)

  if (target.type !== 'ellipse') {
    return {
      x: target.x + endpoint.anchor.u * target.w,
      y: target.y + endpoint.anchor.v * target.h,
    }
  }

  const dx = endpoint.anchor.u - 0.5
  const dy = endpoint.anchor.v - 0.5
  const length = Math.sqrt((dx * dx) / 0.25 + (dy * dy) / 0.25) || 1
  const u = 0.5 + dx / length
  const v = 0.5 + dy / length
  return { x: target.x + u * target.w, y: target.y + v * target.h }
}

function getMembershipBounds(object: CanvasObject, objects: CanvasObject[]): BoxObjectBase {
  if (isBoxObject(object)) return object

  const start = getConnectorEndpointPoint(object.start, objects)
  const end = getConnectorEndpointPoint(object.end, objects)
  return {
    id: object.id,
    text: object.text,
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    w: Math.max(1, Math.abs(end.x - start.x)),
    h: Math.max(1, Math.abs(end.y - start.y)),
  }
}

function frameForObject(board: BoardState, object: CanvasObject): string | undefined {
  if (object.type === 'frame') return undefined
  const bounds = getMembershipBounds(object, board.objects)
  const frames = board.objects.filter((item): item is FrameObject => item.type === 'frame')
  return frames.reverse().find((frame) => frameContentContains(frame, bounds))?.id
}

function withFrameMembership(board: BoardState, object: CanvasObject): CanvasObject {
  if (object.type === 'frame') return object
  const frameId = frameForObject(board, object)
  if (frameId === object.frameId) return object
  return { ...object, frameId }
}

function reconcileMembersOfFrame(board: BoardState): BoardState {
  return {
    ...board,
    objects: board.objects.map((object) =>
      object.type !== 'frame'
        ? withFrameMembership(board, object)
        : object,
    ),
  }
}

function addObjects(
  board: BoardState,
  objects: CanvasObject[],
  reconcileExisting = false,
): BoardState {
  const next = { ...board, objects: [...board.objects, ...objects] }
  if (reconcileExisting && objects.some((object) => object.type === 'frame')) {
    return reconcileMembersOfFrame(next)
  }

  const addedIds = new Set(objects.map((object) => object.id))
  return {
    ...next,
    objects: next.objects.map((object) =>
      object.type !== 'frame' && addedIds.has(object.id)
        ? withFrameMembership(next, object)
        : object,
    ),
  }
}

function deleteObjects(board: BoardState, ids: string[]): BoardState {
  const deletedIds = new Set(ids)
  if (deletedIds.size === 0) return board
  const deletedFrameIds = new Set(
    board.objects
      .filter((object) => object.type === 'frame' && deletedIds.has(object.id))
      .map((object) => object.id),
  )

  const survivors = board.objects
    .filter((object) => !deletedIds.has(object.id))
    .map((object) => {
      if (object.type !== 'connector') return object
      const start = object.start.kind === 'bound' && deletedIds.has(object.start.targetId)
        ? getConnectorEndpointPoint(object.start, board.objects)
        : null
      const end = object.end.kind === 'bound' && deletedIds.has(object.end.targetId)
        ? getConnectorEndpointPoint(object.end, board.objects)
        : null
      if (!start && !end) return object
      return {
        ...object,
        start: start ? { kind: 'free' as const, ...start } : object.start,
        end: end ? { kind: 'free' as const, ...end } : object.end,
      }
    })

  const next = { ...board, objects: survivors }
  if (deletedFrameIds.size === 0) return next
  return {
    ...next,
    objects: next.objects.map((object) =>
      object.type !== 'frame' && object.frameId && deletedFrameIds.has(object.frameId)
        ? withFrameMembership(next, object)
        : object,
    ),
  }
}

function changeLayerOrder(
  board: BoardState,
  ids: string[],
  direction: 'forward' | 'backward',
): BoardState {
  const selectedIds = new Set(ids)
  const frames = board.objects.filter((object) => object.type === 'frame')
  const content = board.objects.filter((object) => object.type !== 'frame')

  const moveWithinLayer = <T extends CanvasObject>(objects: T[]): T[] => {
    const reordered = [...objects]
    if (direction === 'forward') {
      for (let index = reordered.length - 2; index >= 0; index -= 1) {
        if (selectedIds.has(reordered[index]!.id) && !selectedIds.has(reordered[index + 1]!.id)) {
          ;[reordered[index], reordered[index + 1]] = [reordered[index + 1]!, reordered[index]!]
        }
      }
    } else {
      for (let index = 1; index < reordered.length; index += 1) {
        if (selectedIds.has(reordered[index]!.id) && !selectedIds.has(reordered[index - 1]!.id)) {
          ;[reordered[index - 1], reordered[index]] = [reordered[index]!, reordered[index - 1]!]
        }
      }
    }
    return reordered
  }

  const reorderedFrames = moveWithinLayer(frames)
  const reorderedContent = moveWithinLayer(content)
  const unchanged = [frames, content].every((layer, layerIndex) => {
    const reordered = layerIndex === 0 ? reorderedFrames : reorderedContent
    return layer.every((object, index) => object.id === reordered[index]?.id)
  })
  if (unchanged) return board
  return { ...board, objects: [...reorderedFrames, ...reorderedContent] }
}

function applyStyle(object: CanvasObject, style: ObjectStylePatch): CanvasObject {
  const strokeStyle = style.strokeStyle ? { strokeStyle: style.strokeStyle } : {}
  switch (object.type) {
    case 'rectangle':
      return {
        ...applyFillStyle(object, style),
        ...strokeStyle,
        ...(style.shape ? { shape: style.shape } : {}),
      }
    case 'sticky':
    case 'ellipse':
    case 'frame':
      return { ...applyFillStyle(object, style), ...strokeStyle }
    case 'text':
      return {
        ...object,
        textColor: style.textColor ?? object.textColor,
        fontSize: style.fontSize ?? object.fontSize,
        textAlign: style.textAlign ?? object.textAlign,
      }
    case 'connector':
      return {
        ...object,
        ...strokeStyle,
        stroke: style.stroke ?? object.stroke,
        strokeWidth: style.strokeWidth ?? object.strokeWidth,
        arrowHead: style.arrowHead ?? object.arrowHead,
        ...(style.routing ? { routing: style.routing } : {}),
      }
  }
}

function applyFillStyle<T extends StickyNoteObject | RectangleObject | EllipseObject | FrameObject>(object: T, style: ObjectStylePatch): T {
  return {
    ...object,
    fill: style.fill ?? object.fill,
    stroke: style.stroke ?? object.stroke,
    strokeWidth: style.strokeWidth ?? object.strokeWidth,
    textColor: style.textColor ?? object.textColor,
    fontSize: style.fontSize ?? object.fontSize,
    textAlign: style.textAlign ?? object.textAlign,
  }
}

function moveEndpoint(endpoint: ConnectorEndpoint, dx: number, dy: number): ConnectorEndpoint {
  return endpoint.kind === 'free'
    ? { ...endpoint, x: endpoint.x + dx, y: endpoint.y + dy }
    : endpoint
}

export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case 'board/titleChanged':
      return { ...state, title: action.title }
    case 'board/reset':
      return createInitialBoard()
    case 'object/added': {
      return addObjects(state, [action.object], true)
    }
    case 'objects/added':
      return addObjects(state, action.objects)
    case 'objects/deleted':
      return deleteObjects(state, action.ids)
    case 'objects/layerChanged':
      return changeLayerOrder(state, action.ids, action.direction)
    case 'object/textChanged':
      return {
        ...state,
        objects: state.objects.map((object) =>
          object.id === action.id ? { ...object, text: action.text } : object,
        ),
      }
    case 'object/geometryChanged': {
      const next = {
        ...state,
        objects: state.objects.map((object) =>
          isBoxObject(object) && object.id === action.id
            ? { ...object, x: action.x, y: action.y, w: action.w, h: action.h }
            : object,
        ),
      }
      const changed = next.objects.find((object) => object.id === action.id)
      return changed && isBoxObject(changed) && changed.type !== 'frame'
        ? {
            ...next,
            objects: next.objects.map((object) =>
              object.id === changed.id && isBoxObject(object)
                ? withFrameMembership(next, object)
                : object,
            ),
          }
        : next
    }
    case 'object/styleChanged':
      return {
        ...state,
        objects: state.objects.map((object) =>
          object.id === action.id ? applyStyle(object, action.style) : object,
        ),
      }
    case 'connector/endpointChanged':
      {
        const next = {
          ...state,
          objects: state.objects.map((object) =>
            object.id === action.id && object.type === 'connector'
              ? { ...object, [action.endpointName]: action.endpoint }
              : object,
          ),
        }
        return {
          ...next,
          objects: next.objects.map((object) =>
            object.id === action.id && object.type !== 'frame'
              ? withFrameMembership(next, object)
              : object,
          ),
        }
      }
    case 'objects/moved': {
      const movingIds = new Set(getMovementIds(state, action.ids))
      const movingFrameIds = new Set(
        state.objects
          .filter((object): object is FrameObject => object.type === 'frame' && movingIds.has(object.id))
          .map((frame) => frame.id),
      )
      const next = {
        ...state,
        objects: state.objects.map((object) => {
          if (isBoxObject(object) && movingIds.has(object.id)) {
            return { ...object, x: object.x + action.dx, y: object.y + action.dy }
          }
          if (object.type === 'connector') {
            const boundIds = [object.start, object.end]
              .filter((endpoint): endpoint is BoundEndpoint => endpoint.kind === 'bound')
              .map((endpoint) => endpoint.targetId)
            const followsMovedFrame =
              boundIds.length > 0 && boundIds.every((id) => movingIds.has(id))
            if (movingIds.has(object.id) || followsMovedFrame) {
              return {
                ...object,
                start: moveEndpoint(object.start, action.dx, action.dy),
                end: moveEndpoint(object.end, action.dx, action.dy),
              }
            }
          }
          return object
        }),
      }

      if (movingFrameIds.size > 0) return next
      return {
        ...next,
        objects: next.objects.map((object) =>
          object.type !== 'frame' && movingIds.has(object.id)
            ? withFrameMembership(next, object)
            : object,
        ),
      }
    }
  }
}
