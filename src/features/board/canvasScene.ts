import { getConnectorBounds, getConnectorPoints, getEndpointPoint, type Bounds, type WorldPoint } from './geometry'
import { FRAME_HEADER_HEIGHT, isBoxObject, type BoxObject, type CanvasObject, type ConnectorEndpoint, type ConnectorObject } from './model'
import type { Viewport } from './coordinates'
import { endpointHeading, type Heading } from './connectorRoute'

export interface ConnectorGeometry {
  start: WorldPoint
  end: WorldPoint
  bounds: Bounds
  headings: readonly [Heading, Heading]
}

export interface DragPreview {
  id: string
  ids: ReadonlySet<string>
  dx: number
  dy: number
}

export function buildCanvasScene(objects: CanvasObject[]) {
  const targets = new Map<string, BoxObject>()
  const frames: BoxObject[] = []
  const content: CanvasObject[] = []
  for (const object of objects) {
    if (isBoxObject(object)) targets.set(object.id, object)
    if (object.type === 'frame') frames.push(object)
    else content.push(object)
  }
  const lines = new Map<string, ConnectorGeometry>()
  for (const object of content) {
    if (object.type !== 'connector') continue
    const [start, end] = getConnectorPoints(object, targets)
    const headings = [endpointHeading(object.start, targets), endpointHeading(object.end, targets)] as const
    lines.set(object.id, { start, end, bounds: getConnectorBounds(start, end), headings })
  }
  return { targets, frames, content, lines }
}

export function getPreviewConnectorGeometry(
  connector: ConnectorObject,
  base: ConnectorGeometry,
  targets: ReadonlyMap<string, BoxObject>,
  drag: DragPreview | null,
  resize: { id: string; bounds: Bounds } | null,
): ConnectorGeometry {
  if (!drag && !resize) return base
  const movingLine = drag?.ids.has(connector.id)
  const resolve = (endpoint: ConnectorEndpoint, point: WorldPoint) => {
    if (endpoint.kind === 'bound' && resize?.id === endpoint.targetId) {
      const target = targets.get(endpoint.targetId)!
      return getEndpointPoint(endpoint, new Map([[target.id, { ...target, ...resize.bounds }]]))
    }
    if (drag && (movingLine || (endpoint.kind === 'bound' && drag.ids.has(endpoint.targetId)))) {
      return { x: point.x + drag.dx, y: point.y + drag.dy }
    }
    return point
  }
  const start = resolve(connector.start, base.start)
  const end = resolve(connector.end, base.end)
  if (start === base.start && end === base.end) return base
  // A directly dragged group must keep the same origin as Konva's native drag.
  const bounds = movingLine && drag
    ? { ...base.bounds, x: base.bounds.x + drag.dx, y: base.bounds.y + drag.dy }
    : getConnectorBounds(start, end)
  return { start, end, bounds, headings: base.headings }
}

export function getCanvasView(viewport: Viewport, width: number, height: number): Bounds {
  const margin = 96 / viewport.scale
  return {
    x: -viewport.x / viewport.scale - margin,
    y: -viewport.y / viewport.scale - margin,
    w: width / viewport.scale + 2 * margin,
    h: height / viewport.scale + 2 * margin,
  }
}

export function isBoxInView(object: BoxObject, view: Bounds, drag: DragPreview | null) {
  const moving = drag?.ids.has(object.id) ? drag : null
  const pad = object.type === 'text' ? 0 : object.strokeWidth / 2
  const h = object.type === 'frame' ? Math.max(object.h, FRAME_HEADER_HEIGHT) : object.h
  const x = object.x + (moving?.dx ?? 0)
  const y = object.y + (moving?.dy ?? 0)
  return x - pad <= view.x + view.w && x + object.w + pad >= view.x
    && y - pad <= view.y + view.h && y + h + pad >= view.y
}

export function isConnectorInView(geometry: ConnectorGeometry, view: Bounds, strokeWidth: number) {
  const { start, end } = geometry
  return Math.min(start.x, end.x) - strokeWidth <= view.x + view.w
    && Math.max(start.x, end.x) + strokeWidth >= view.x
    && Math.min(start.y, end.y) - strokeWidth <= view.y + view.h
    && Math.max(start.y, end.y) + strokeWidth >= view.y
}
