import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import {
  Circle,
  Ellipse,
  Group,
  Layer,
  Line,
  Path,
  Rect,
  Stage,
  Text,
  Transformer,
} from 'react-konva'
import type { KonvaEventObject, Node as KonvaNode } from 'konva/lib/Node'
import type { Group as KonvaGroup } from 'konva/lib/Group'
import type { Stage as KonvaStage } from 'konva/lib/Stage'
import type { Transformer as KonvaTransformer } from 'konva/lib/shapes/Transformer'
import {
  getEndpointPoint,
  getMarqueeSelection,
  findPerimeterAnchor,
  type Bounds,
  type WorldPoint,
} from './geometry'
import { buildCanvasScene, getCanvasView, getPreviewConnectorGeometry, isBoxInView, isConnectorInView, type ConnectorGeometry, type DragPreview } from './canvasScene'
import { readWheel, screenToWorld, zoomAtPoint, type Viewport } from './coordinates'
import {
  FRAME_HEADER_HEIGHT,
  getMovementIds,
  MIN_OBJECT_SIZE,
  isBoxObject,
  type BoardState,
  type BoxObject,
  type CanvasObject,
  type ConnectorEndpoint,
  type ConnectorObject,
} from './model'
import type { Tool } from './BoardToolbar'
import { clickBounds, cornerRadius, dashPattern, dragBounds, isBoxTool, isRectLike, objectTextArea, placesOnClick, shapePath } from './shapes'
import { canQuickConnect, SIDE_ANCHORS, SIDES, snapMove, snapTargets, type Side, type SnapGuide, type SnapTargets } from './layoutTools'
import type { ShapeKind } from './model'
import { routeConnector } from './connectorRoute'

const OBJECT_TEXT_INSET = 14
const CONNECTOR_BIND_DISTANCE = 24
const SELECTION_INK = '#5546b8'
const HANDLE_FILL = '#fffdfa'
const BOARD_FONT = 'system-ui, "Segoe UI", sans-serif'
const GUIDE_INK = '#e0457b'

interface BoardCanvasProps {
  board: BoardState
  interactive: boolean
  readOnly?: boolean
  activeTool: Tool
  selectedIds: string[]
  viewport: Viewport
  /** Creates a box filling the bounds the user drew (or the tool's default size for a click). */
  onCreateObject: (tool: Tool, bounds: Bounds) => string
  /** Outline used by the shape tool, for the drawing preview. */
  shapeKind?: ShapeKind
  /** Adds a connected copy of a box on one side; returns the new box id. */
  onQuickConnect?: (sourceId: string, side: Side) => string | undefined
  onCreateConnector: (start: ConnectorEndpoint, end: ConnectorEndpoint, arrow: boolean) => string
  onMoveObjects: (ids: string[], dx: number, dy: number) => void
  onResizeObject: (id: string, bounds: Bounds, fontSize?: number) => void
  onConnectorEndpointChange: (
    id: string,
    endpointName: 'start' | 'end',
    endpoint: ConnectorEndpoint,
  ) => void
  onSelect: (ids: string[]) => void
  onTextChange: (id: string, text: string) => void
  onTextEditEnd: () => void
  onBusyChange: (busy: boolean) => void
  onRegisterCancel: (cancel: () => void) => void
  onViewportChange: (viewport: Viewport) => void
}

interface MarqueeGesture {
  start: WorldPoint
  current: WorldPoint
  additive?: boolean
}

interface ConnectorPreview {
  id: string
  endpointName: 'start' | 'end'
  point: WorldPoint
}

interface CanvasInteractions {
  beginObjectDrag: (object: CanvasObject, event: KonvaEventObject<MouseEvent>, position: WorldPoint) => void
  beginConnectorFromObject: (event: KonvaEventObject<MouseEvent>) => void
  finishDrag: () => void
  /** Returns the snapped position the dragged node should take. */
  moveDrag: (id: string, x: number, y: number, free: boolean) => WorldPoint | null
  beginQuickConnect: (sourceId: string, side: Side, event: KonvaEventObject<MouseEvent>) => void
  editText: (id: string) => void
  moveConnectorBody: (id: string, dx: number, dy: number) => void
  moveEndpoint: (id: string, name: 'start' | 'end', point: WorldPoint) => void
  endEndpoint: (id: string, name: 'start' | 'end', point: WorldPoint) => void
}

interface ResizePreview {
  id: string
  bounds: Bounds
}

export function BoardCanvas({
  board,
  interactive,
  readOnly = false,
  activeTool,
  selectedIds,
  viewport,
  onCreateObject,
  shapeKind,
  onQuickConnect,
  onCreateConnector,
  onMoveObjects,
  onResizeObject,
  onConnectorEndpointChange,
  onSelect,
  onTextChange,
  onTextEditEnd,
  onBusyChange,
  onRegisterCancel,
  onViewportChange,
}: BoardCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const transformerRef = useRef<KonvaTransformer>(null)
  const groupRefs = useRef(new Map<string, KonvaGroup>())
  const dragOrigin = useRef<{ id: string; ids: string[]; idSet: ReadonlySet<string>; x: number; y: number } | null>(null)
  const marqueeGesture = useRef<MarqueeGesture | null>(null)
  const connectorGesture = useRef<MarqueeGesture | null>(null)
  const pendingTextEdit = useRef<string | null>(null)
  const didMarquee = useRef(false)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [editingObjectId, setEditingObjectId] = useState<string | null>(null)
  const [marquee, setMarquee] = useState<Bounds | null>(null)
  const [connectorDraft, setConnectorDraft] = useState<MarqueeGesture | null>(null)
  const latestDragPreview = useRef<DragPreview | null>(null)
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null)
  const [connectorPreview, setConnectorPreview] = useState<ConnectorPreview | null>(null)
  const [resizePreview, setResizePreview] = useState<ResizePreview | null>(null)
  const drawGesture = useRef<MarqueeGesture | null>(null)
  const [drawDraft, setDrawDraft] = useState<Bounds | null>(null)
  const [drawHint, setDrawHint] = useState<{ x: number; y: number; id: number } | null>(null)
  useEffect(() => {
    if (!drawHint) return
    const timer = window.setTimeout(() => setDrawHint(null), 1800)
    return () => window.clearTimeout(timer)
  }, [drawHint])
  const snapRef = useRef<{ moving: Bounds; targets: SnapTargets } | null>(null)
  const [guides, setGuides] = useState<SnapGuide[]>([])
  const quickRef = useRef<{ sourceId: string; side: Side; origin: WorldPoint } | null>(null)
  const scene = useMemo(() => buildCanvasScene(board.objects), [board.objects])
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const editingObject = board.objects.find((object) => object.id === editingObjectId)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!editingObjectId) return
    // After the opening click settles: a fresh text box's placeholder is selected so typing replaces it;
    // otherwise the caret continues at the end of the existing text.
    const frame = requestAnimationFrame(() => {
      const field = editorRef.current
      if (!field) return
      field.focus({ preventScroll: true })
      if (field.value === 'Text') field.select()
      else field.setSelectionRange(field.value.length, field.value.length)
    })
    return () => cancelAnimationFrame(frame)
  }, [editingObjectId])
  const busy = Boolean(editingObject || marquee || dragPreview || connectorPreview || resizePreview || drawDraft)
  useLayoutEffect(() => onBusyChange(busy), [busy, onBusyChange])
  const selectedObject = selectedIds.length === 1
    ? board.objects.find((object) => object.id === selectedIds[0])
    : undefined

  useEffect(() => {
    const element = canvasRef.current
    if (!element) return

    setDimensions({ width: element.clientWidth, height: element.clientHeight })
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        setDimensions({
          width: Math.round(entry.contentRect.width),
          height: Math.round(entry.contentRect.height),
        })
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const cancelGesture = useCallback(() => {
    marqueeGesture.current = null
    connectorGesture.current = null
    pendingTextEdit.current = null
    dragOrigin.current = null
    drawGesture.current = null
    snapRef.current = null
    quickRef.current = null
    didMarquee.current = false
    groupRefs.current.forEach((node) => node.stopDrag())
    transformerRef.current?.stopTransform()
    setMarquee(null)
    setConnectorDraft(null)
    latestDragPreview.current = null
    setDragPreview(null)
    setConnectorPreview(null)
    setResizePreview(null)
    setDrawDraft(null)
    setGuides([])
  }, [])

  useEffect(() => {
    onRegisterCancel(cancelGesture)
    return () => onRegisterCancel(() => {})
  }, [cancelGesture, onRegisterCancel])

  useEffect(() => {
    const transformer = transformerRef.current
    const selected = selectedObject && isBoxObject(selectedObject) ? selectedObject : null
    const group = selected ? groupRefs.current.get(selected.id) : undefined
    transformer?.nodes(group && editingObjectId === null ? [group] : [])
    transformer?.getLayer()?.batchDraw()
  }, [activeTool, selectedObject, editingObjectId, board.objects])

  const setGroupRef = useCallback((id: string, node: KonvaGroup | null) => {
    if (node) groupRefs.current.set(id, node)
    else groupRefs.current.delete(id)
  }, [])

  const worldPointer = (stage: KonvaStage): WorldPoint | null => {
    const pointer = stage.getPointerPosition()
    return pointer ? screenToWorld(pointer, viewport) : null
  }

  const endpointAt = (point: WorldPoint): ConnectorEndpoint => {
    let nearest: { object: BoxObject; anchor: { u: number; v: number }; distance: number } | null = null
    for (const object of scene.targets.values()) {
      if (object.type === 'frame' || object.type === 'text') continue
      const anchor = findPerimeterAnchor(object, point)
      const candidate = getEndpointPoint({ kind: 'bound', targetId: object.id, anchor }, scene.targets)
      const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
      if (distance <= CONNECTOR_BIND_DISTANCE / viewport.scale && (!nearest || distance < nearest.distance)) {
        nearest = { object, anchor, distance }
      }
    }
    return nearest
      ? { kind: 'bound', targetId: nearest.object.id, anchor: nearest.anchor }
      : { kind: 'free', x: point.x, y: point.y }
  }

  const selectObject = (id: string, additive: boolean) => {
    if (!additive) {
      onSelect([id])
      return [id]
    }
    const next = selectedIds.includes(id)
      ? selectedIds.filter((selectedId) => selectedId !== id)
      : [...selectedIds, id]
    onSelect(next)
    return next
  }

  const beginObjectDrag = (
    object: CanvasObject,
    event: KonvaEventObject<MouseEvent>,
    position: WorldPoint,
  ) => {
    if (activeTool !== 'select') return
    if (readOnly) {
      selectObject(object.id, event.evt.shiftKey)
      return
    }
    const nextIds = selectedIds.includes(object.id)
      ? selectedIds
      : selectObject(object.id, event.evt.shiftKey)
    if (event.evt.shiftKey && selectedIds.includes(object.id)) {
      onSelect(selectedIds.filter((id) => id !== object.id))
      return
    }
    const ids = getMovementIds(board, nextIds)
    const idSet = new Set(ids)
    dragOrigin.current = { id: object.id, ids, idSet, x: position.x, y: position.y }
    // Snap against what is on screen: off-screen objects can't be seen to line up with.
    const moving = ids.flatMap((id) => scene.targets.get(id) ?? [])
    const visible = getCanvasView(viewport, dimensions.width, dimensions.height)
    snapRef.current = moving.length ? {
      moving: unionBounds(moving),
      targets: snapTargets([...scene.targets.values()].filter((item) => !idSet.has(item.id) && isBoxInView(item, visible, null))),
    } : null
  }

  const handleWheel = (event: KonvaEventObject<WheelEvent>) => {
    event.evt.preventDefault()
    const stage = event.target.getStage()
    const pointer = stage?.getPointerPosition()
    if (!pointer) return
    const intent = readWheel(event.evt)
    if (intent.kind === 'zoom') onViewportChange(zoomAtPoint(viewport, pointer, viewport.scale * intent.factor))
    else onViewportChange({ ...viewport, x: viewport.x + intent.dx, y: viewport.y + intent.dy })
  }

  const handleStageDrag = (stage: KonvaStage) => {
    onViewportChange({ ...viewport, x: stage.x(), y: stage.y() })
  }

  const beginCanvasGesture = (stage: KonvaStage, additive: boolean) => {
    const point = worldPointer(stage)
    if (!point) return

    if (activeTool === 'select') {
      marqueeGesture.current = { start: point, current: point, additive }
      setMarquee({ x: point.x, y: point.y, w: 0, h: 0 })
    } else if (activeTool === 'connector' || activeTool === 'arrow') {
      connectorGesture.current = { start: point, current: point }
      setConnectorDraft({ start: point, current: point })
    } else if (isBoxTool(activeTool)) {
      drawGesture.current = { start: point, current: point }
    }
  }

  const beginConnectorFromObject = (event: KonvaEventObject<MouseEvent>) => {
    if (activeTool !== 'connector' && activeTool !== 'arrow') return
    const stage = event.target.getStage()
    const point = stage ? worldPointer(stage) : null
    if (!point) return
    const gesture = { start: point, current: point }
    connectorGesture.current = gesture
    setConnectorDraft(gesture)
  }

  const drawnBounds = (gesture: MarqueeGesture, point: WorldPoint, event?: MouseEvent): Bounds | null => {
    if (!isBoxTool(activeTool)) return null
    const dragged = Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) * viewport.scale > 4
    return dragged
      ? dragBounds(gesture.start, point, { square: event?.shiftKey, fromCenter: event?.altKey })
      : null
  }

  const updateCanvasGesture = (stage: KonvaStage, event?: MouseEvent) => {
    if (!marqueeGesture.current && !connectorGesture.current && !drawGesture.current) return
    const point = worldPointer(stage)
    if (!point) return
    if (drawGesture.current) {
      drawGesture.current = { ...drawGesture.current, current: point }
      setDrawDraft(drawnBounds(drawGesture.current, point, event))
    }
    if (marqueeGesture.current) {
      const gesture = { ...marqueeGesture.current, current: point }
      marqueeGesture.current = gesture
      setMarquee(normalizedBounds(gesture.start, point))
    }
    if (connectorGesture.current) {
      const gesture = { ...connectorGesture.current, current: point }
      connectorGesture.current = gesture
      setConnectorDraft(gesture)
    }
  }

  const finishCanvasGesture = (stage: KonvaStage, event?: MouseEvent) => {
    const point = worldPointer(stage)
    const draw = drawGesture.current
    drawGesture.current = null
    setDrawDraft(null)
    if (draw && point && isBoxTool(activeTool)) {
      const drawn = drawnBounds(draw, point, event)
      const bounds = drawn ?? (placesOnClick(activeTool) ? clickBounds(activeTool, draw.start, shapeKind) : null)
      const screen = stage.getPointerPosition()
      if (!bounds && screen) setDrawHint({ x: screen.x, y: screen.y, id: Date.now() })
      const id = bounds ? onCreateObject(activeTool, bounds) : ''
      if (id) {
        setDrawHint(null)
        onSelect([id])
        // Like Miro and FigJam, a new box is ready for typing straight away.
        if (activeTool !== 'frame') pendingTextEdit.current = id
      }
    }
    const selectionGesture = marqueeGesture.current
    if (selectionGesture && point) {
      const bounds = normalizedBounds(selectionGesture.start, point)
      const direction = point.x >= selectionGesture.start.x ? 'contain' : 'intersect'
      const found = getMarqueeSelection(
        board.objects,
        bounds,
        direction,
        4 / viewport.scale,
      )
      const next = selectionGesture.additive
        ? [...new Set([...selectedIds, ...found])]
        : found
      onSelect(next)
      if (Math.hypot(point.x - selectionGesture.start.x, point.y - selectionGesture.start.y) > 2 / viewport.scale) {
        didMarquee.current = true
      }
    }

    const lineGesture = connectorGesture.current
    const quick = quickRef.current
    quickRef.current = null
    if (quick && lineGesture) {
      const dragged = point && Math.hypot(point.x - quick.origin.x, point.y - quick.origin.y) * viewport.scale > 8
      if (dragged) {
        const id = onCreateConnector(
          { kind: 'bound', targetId: quick.sourceId, anchor: SIDE_ANCHORS[quick.side] },
          endpointAt(point),
          true,
        )
        onSelect([id])
      } else {
        const id = onQuickConnect?.(quick.sourceId, quick.side)
        if (id) {
          onSelect([id])
          pendingTextEdit.current = id
        }
      }
    } else if (lineGesture && point && Math.hypot(point.x - lineGesture.start.x, point.y - lineGesture.start.y) > 8 / viewport.scale) {
      const id = onCreateConnector(
        endpointAt(lineGesture.start),
        endpointAt(point),
        activeTool === 'arrow',
      )
      onSelect([id])
    }

    marqueeGesture.current = null
    connectorGesture.current = null
    setMarquee(null)
    setConnectorDraft(null)
    if (pendingTextEdit.current) {
      setEditingObjectId(pendingTextEdit.current)
      pendingTextEdit.current = null
    }
  }

  const moveDrag = (id: string, x: number, y: number, free: boolean) => {
    const origin = dragOrigin.current
    if (origin?.id !== id) return null
    let dx = x - origin.x, dy = y - origin.y
    const snap = snapRef.current
    if (snap && !free) {
      const snapped = snapMove(snap.moving, dx, dy, snap.targets, 6 / viewport.scale)
      dx = snapped.dx
      dy = snapped.dy
      setGuides(snapped.guides)
    } else setGuides([])
    const preview = { id, ids: origin.idSet, dx, dy }
    latestDragPreview.current = preview
    setDragPreview(preview)
    return { x: origin.x + dx, y: origin.y + dy }
  }

  const finishDrag = () => {
    const origin = dragOrigin.current
    const preview = latestDragPreview.current
    if (origin && preview && (preview.dx !== 0 || preview.dy !== 0)) {
      onMoveObjects(origin.ids, preview.dx, preview.dy)
    }
    dragOrigin.current = null
    snapRef.current = null
    latestDragPreview.current = null
    setDragPreview(null)
    setGuides([])
  }

  const resizeSelected = () => {
    const object = selectedObject
    if (!object || !isBoxObject(object)) return
    const node = transformerRef.current?.nodes()[0]
    if (!node) return

    const bounds = transformedBounds(node, object)
    const corner = /^(top|bottom)-(left|right)$/.test(transformerRef.current?.getActiveAnchor() ?? '')
    node.scaleX(1)
    node.scaleY(1)
    // Corner-dragging a text box scales its type, like Excalidraw and tldraw; side handles only rewrap.
    const fontSize = object.type === 'text' && corner
      ? Math.round(Math.max(8, Math.min(256, object.fontSize * bounds.h / object.h)))
      : undefined
    onResizeObject(object.id, bounds, fontSize === object.fontSize ? undefined : fontSize)
    setResizePreview(null)
  }

  const interactionsRef = useRef<CanvasInteractions | null>(null)
  useLayoutEffect(() => {
    interactionsRef.current = {
      beginObjectDrag,
      beginConnectorFromObject,
      finishDrag,
      moveDrag,
      beginQuickConnect(sourceId, side, event) {
        event.cancelBubble = true
        const object = scene.targets.get(sourceId)
        const stage = event.target.getStage()
        const origin = stage ? worldPointer(stage) : null
        if (!object || !origin) return
        const anchor = SIDE_ANCHORS[side]
        const start = { x: object.x + object.w * anchor.u, y: object.y + object.h * anchor.v }
        quickRef.current = { sourceId, side, origin }
        connectorGesture.current = { start, current: start }
      },
      editText(id) {
        if (readOnly) return
        onSelect([id])
        setEditingObjectId(id)
      },
      moveConnectorBody(id, dx, dy) {
        dragOrigin.current = null
        latestDragPreview.current = null
        setDragPreview(null)
        onMoveObjects([id], dx, dy)
      },
      moveEndpoint(id, endpointName, point) {
        setConnectorPreview({ id, endpointName, point })
      },
      endEndpoint(id, endpointName, point) {
        onConnectorEndpointChange(id, endpointName, endpointAt(point))
        setConnectorPreview(null)
      },
    }
  })

  const view = getCanvasView(viewport, dimensions.width, dimensions.height)
  const keepMounted = (id: string) =>
    id === editingObjectId || id === resizePreview?.id || id === dragPreview?.id
    || id === connectorPreview?.id || (activeTool === 'select' && id === selectedObject?.id)
  const editing = readOnly || editingObjectId !== null
  const renderBox = (object: BoxObject) => {
    if (!keepMounted(object.id) && !isBoxInView(object, view, dragPreview)) return null
    const moving = dragPreview?.ids.has(object.id) ? dragPreview : null
    return (
      <CanvasBox
        activeTool={activeTool}
        editing={editing}
        interactions={interactionsRef}
        key={object.id}
        object={object}
        offsetX={moving?.dx ?? 0}
        offsetY={moving?.dy ?? 0}
        selected={selectedSet.has(object.id)}
        setRef={setGroupRef}
        viewportScale={viewport.scale}
      />
    )
  }
  const renderConnector = (connector: ConnectorObject) => {
    const base = scene.lines.get(connector.id)!
    const geometry = getPreviewConnectorGeometry(connector, base, scene.targets, dragPreview, resizePreview)
    if (!keepMounted(connector.id) && !isConnectorInView(geometry, view, connector.strokeWidth)) return null
    return (
      <CanvasConnector
        activeTool={activeTool}
        connector={connector}
        editing={editing}
        geometry={geometry}
        interactions={interactionsRef}
        key={connector.id}
        previewEndpoint={connectorPreview?.id === connector.id ? connectorPreview : null}
        selected={selectedSet.has(connector.id)}
        showHandles={!readOnly && selectedObject?.id === connector.id}
        viewportScale={viewport.scale}
      />
    )
  }
  return (
    <div
      aria-label="Mirro whiteboard canvas"
      aria-keyshortcuts="V H Space N R O T F L A Enter"
      className={`canvas-grid absolute inset-0 ${interactive ? '' : 'pointer-events-none'} ${activeTool === 'hand' ? 'cursor-grab active:cursor-grabbing' : activeTool === 'sticky' || activeTool === 'rectangle' || activeTool === 'ellipse' || activeTool === 'text' || activeTool === 'frame' || activeTool === 'connector' || activeTool === 'arrow' ? 'cursor-crosshair' : 'cursor-default'}`}
      ref={canvasRef}
      role="region"
      tabIndex={interactive ? 0 : -1}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget || readOnly || editingObjectId) return
        if (selectedObject && isBoxObject(selectedObject)) {
          event.preventDefault()
          setEditingObjectId(selectedObject.id)
        }
      }}
      style={{
        '--grid-opacity': Math.min(0.55, 0.04 + 0.51 * viewport.scale),
        backgroundSize: `${26 * viewport.scale}px ${26 * viewport.scale}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      } as CSSProperties}
    >
      {dimensions.width > 0 && dimensions.height > 0 && (
        <Stage
          draggable={interactive && activeTool === 'hand'}
          height={dimensions.height}
          onClick={(event) => {
            if (didMarquee.current) {
              didMarquee.current = false
              return
            }
            if (event.target === event.target.getStage() && activeTool === 'select') onSelect([])
          }}
          onDragMove={(event) => {
            if (event.target === event.currentTarget) handleStageDrag(event.target as KonvaStage)
          }}
          onDragEnd={(event) => {
            if (event.target === event.currentTarget) handleStageDrag(event.target as KonvaStage)
          }}
          onMouseDown={(event) => {
            canvasRef.current?.focus({ preventScroll: true })
            const stage = event.target.getStage()
            const createsOnCanvas =
              activeTool !== 'select' &&
              activeTool !== 'hand' &&
              activeTool !== 'connector' &&
              activeTool !== 'arrow'
            if (stage && (event.target === stage || createsOnCanvas)) {
              beginCanvasGesture(stage, event.evt.shiftKey)
            }
          }}
          onMouseMove={(event) => {
            const stage = event.target.getStage()
            if (stage) updateCanvasGesture(stage, event.evt)
          }}
          onMouseUp={(event) => {
            const stage = event.target.getStage()
            if (stage) finishCanvasGesture(stage, event.evt)
          }}
          onWheel={handleWheel}
          scaleX={viewport.scale}
          scaleY={viewport.scale}
          width={dimensions.width}
          x={viewport.x}
          y={viewport.y}
        >
          <Layer>
            {scene.frames.map(renderBox)}
            {scene.content.map((object) => object.type === 'connector' ? renderConnector(object) : renderBox(object))}

            {marquee && (
              <Rect
                dash={[5 / viewport.scale, 4 / viewport.scale]}
                fill="rgba(85, 70, 184, 0.08)"
                listening={false}
                stroke={SELECTION_INK}
                strokeWidth={1 / viewport.scale}
                {...marquee}
              />
            )}
            {drawDraft && isBoxTool(activeTool) && (
              <DrawPreview bounds={drawDraft} shape={activeTool === 'rectangle' ? shapeKind : undefined} tool={activeTool} viewportScale={viewport.scale} />
            )}
            {guides.map((guide, index) => (
              <Line
                key={index}
                listening={false}
                points={guide.axis === 'x' ? [guide.at, guide.from, guide.at, guide.to] : [guide.from, guide.at, guide.to, guide.at]}
                stroke={GUIDE_INK}
                strokeWidth={1 / viewport.scale}
              />
            ))}
            {connectorDraft && (
              <Line
                dash={[7 / viewport.scale, 5 / viewport.scale]}
                listening={false}
                points={[
                  connectorDraft.start.x,
                  connectorDraft.start.y,
                  connectorDraft.current.x,
                  connectorDraft.current.y,
                ]}
                stroke={SELECTION_INK}
                strokeWidth={2 / viewport.scale}
              />
            )}

            {!readOnly && selectedObject &&
              isBoxObject(selectedObject) &&
              activeTool === 'select' &&
              editingObjectId === null && (
              <Transformer
                anchorFill={HANDLE_FILL}
                anchorSize={9}
                anchorStroke={SELECTION_INK}
                anchorStrokeWidth={1.25}
                anchorCornerRadius={2}
                borderStroke={SELECTION_INK}
                borderStrokeWidth={1}
                boundBoxFunc={(oldBox, newBox) =>
                  newBox.width < MIN_OBJECT_SIZE || newBox.height < MIN_OBJECT_SIZE ? oldBox : newBox
                }
                enabledAnchors={selectedObject.type === 'text'
                  ? ['top-left', 'top-right', 'middle-left', 'middle-right', 'bottom-left', 'bottom-right']
                  : ['top-left', 'top-center', 'top-right', 'middle-left', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']}
                keepRatio={selectedObject.type === 'text'}
                onTransform={() => {
                  const object = selectedObject
                  const node = object ? groupRefs.current.get(object.id) : undefined
                  if (object && isBoxObject(object) && node) {
                    setResizePreview({
                      id: object.id,
                      bounds: transformedBounds(node, object),
                    })
                  }
                }}
                onTransformEnd={resizeSelected}
                ref={transformerRef}
                rotateEnabled={false}
              />
            )}
            {!readOnly && onQuickConnect && selectedObject && canQuickConnect(selectedObject) &&
              activeTool === 'select' && editingObjectId === null && !dragPreview && !resizePreview && (
              <QuickConnectHandles interactions={interactionsRef} object={selectedObject} viewportScale={viewport.scale} />
            )}
          </Layer>
        </Stage>
      )}
      {drawHint && isBoxTool(activeTool) && (
        <div className="canvas-draw-hint" key={drawHint.id} role="status" style={{ left: drawHint.x, top: drawHint.y }}>
          Drag to draw {activeTool === 'frame' ? 'a frame' : 'the shape'}
        </div>
      )}

      {editingObject && isBoxObject(editingObject) && (
        <textarea
          ref={editorRef}
          aria-label={editorLabel(editingObject)}
          autoFocus
          className="note-editor"
          onBlur={() => {
            setEditingObjectId(null)
            onTextEditEnd()
          }}
          onChange={(event) => onTextChange(editingObject.id, event.target.value)}
          spellCheck
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }}
          style={{
            left: viewport.x + (editingObject.x + editorArea(editingObject).x) * viewport.scale,
            top: viewport.y + (editingObject.y + editorArea(editingObject).y) * viewport.scale,
            width: Math.max(24, editorArea(editingObject).w * viewport.scale),
            height: Math.max(24, editorArea(editingObject).h * viewport.scale),
            fontSize: Math.max(9, editingObject.fontSize * viewport.scale),
            color: editingObject.textColor,
            textAlign: editingObject.textAlign,
          }}
          value={editingObject.text}
        />
      )}
    </div>
  )
}

interface CanvasBoxProps {
  object: BoxObject
  activeTool: Tool
  selected: boolean
  editing: boolean
  viewportScale: number
  offsetX: number
  offsetY: number
  setRef: (id: string, node: KonvaGroup | null) => void
  interactions: RefObject<CanvasInteractions | null>
}

const CanvasBox = memo(function CanvasBox({
  object, activeTool, selected, editing, viewportScale, offsetX, offsetY, setRef, interactions,
}: CanvasBoxProps) {
  const [hovered, setHovered] = useState(false)
  const objectRef = useCallback((node: KonvaGroup | null) => setRef(object.id, node), [object.id, setRef])
  const draggable = activeTool === 'select' && !editing
  const emphasized = selected || (hovered && activeTool === 'select' && !editing)
  // The HTML editor draws the text while editing; drawing it on the canvas too ghosts the glyphs.
  const visualText = editing ? '' : object.text
  const dash = object.type !== 'text' ? dashPattern(object.strokeStyle, object.strokeWidth) : undefined
  const textArea = objectTextArea(object)

  return (
    <Group
      draggable={draggable}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDblClick={() => {
        interactions.current?.editText(object.id)
      }}
      onDragEnd={(event) => {
        if (event.target === event.currentTarget) interactions.current?.finishDrag()
      }}
      onDragMove={(event) => {
        if (event.target === event.currentTarget) {
          const free = event.evt.ctrlKey || event.evt.metaKey
          const snapped = interactions.current?.moveDrag(object.id, event.target.x(), event.target.y(), free)
          if (snapped) event.target.position(snapped)
        }
      }}
      onMouseUp={(event) => {
        if (event.target === event.currentTarget) interactions.current?.finishDrag()
      }}
      onMouseDown={(event) => {
        if (activeTool === 'select') interactions.current?.beginObjectDrag(object, event, object)
        else interactions.current?.beginConnectorFromObject(event)
      }}
      ref={objectRef}
      x={object.x + offsetX}
      y={object.y + offsetY}
    >
      {object.type === 'sticky' && (
        <Rect
          cornerRadius={3}
          fill={object.fill}
          height={object.h}
          shadowBlur={14}
          shadowColor="#2b2618"
          shadowForStrokeEnabled={false}
          shadowOffset={{ x: 0, y: 4 }}
          shadowOpacity={0.13}
          stroke={emphasized ? SELECTION_INK : 'rgba(0,0,0,0)'}
          strokeWidth={emphasized ? 1.5 / viewportScale : 0}
          width={object.w}
        />
      )}
      {object.type === 'rectangle' && (isRectLike(object.shape) ? (
        <Rect
          cornerRadius={cornerRadius(object.shape, object.w, object.h)}
          dash={dash}
          fill={object.fill}
          height={object.h}
          lineCap="round"
          stroke={emphasized ? SELECTION_INK : object.stroke}
          strokeWidth={emphasized ? 1.35 / viewportScale : object.strokeWidth}
          width={object.w}
        />
      ) : (
        <Path
          data={shapePath(object.shape, object.w, object.h)}
          dash={dash}
          fill={object.fill}
          lineCap="round"
          lineJoin="round"
          stroke={emphasized ? SELECTION_INK : object.stroke}
          strokeWidth={emphasized ? 1.35 / viewportScale : object.strokeWidth}
        />
      ))}
      {object.type === 'ellipse' && (
        <Ellipse
          dash={dash}
          lineCap="round"
          fill={object.fill}
          height={object.h}
          stroke={emphasized ? SELECTION_INK : object.stroke}
          strokeWidth={emphasized ? 1.35 / viewportScale : object.strokeWidth}
          width={object.w}
          x={object.w / 2}
          y={object.h / 2}
        />
      )}
      {object.type === 'frame' && (
        <>
          <Rect
            fill={object.fill}
            height={object.h}
            stroke={emphasized ? SELECTION_INK : object.stroke}
            strokeWidth={emphasized ? 1.35 / viewportScale : object.strokeWidth}
            width={object.w}
          />
          <Rect fill="rgba(49, 42, 64, 0.045)" height={Math.min(object.h, FRAME_HEADER_HEIGHT)} listening={false} width={object.w} />
          <Line
            listening={false}
            points={[0, FRAME_HEADER_HEIGHT, object.w, FRAME_HEADER_HEIGHT]}
            stroke={object.stroke}
            strokeWidth={object.strokeWidth}
          />
        </>
      )}
      {object.type === 'text' && (
        <Rect
          fill="rgba(255,255,255,0.01)"
          height={object.h}
          stroke={emphasized ? SELECTION_INK : 'rgba(0,0,0,0)'}
          strokeWidth={emphasized ? 1 / viewportScale : 0}
          width={object.w}
        />
      )}
      {object.type !== 'text' && object.type !== 'frame' && visualText && (
        <Text
          align={object.textAlign}
          fill={object.textColor}
          fontFamily={BOARD_FONT}
          fontSize={object.fontSize}
          height={textArea.h}
          listening={false}
          lineHeight={1.4}
          text={visualText}
          verticalAlign={object.type === 'sticky' ? 'top' : 'middle'}
          width={textArea.w}
          x={textArea.x}
          y={textArea.y}
        />
      )}
      {object.type === 'text' && !editing && (
        <Text
          align={object.textAlign}
          fill={object.textColor}
          fontFamily={BOARD_FONT}
          fontSize={object.fontSize}
          height={object.h}
          listening={false}
          lineHeight={1.4}
          text={object.text}
          verticalAlign="top"
          width={object.w}
          x={0}
          y={0}
        />
      )}
      {object.type === 'frame' && (
        <Text
          fill={object.textColor}
          fontFamily={BOARD_FONT}
          fontSize={object.fontSize}
          fontStyle="600"
          height={FRAME_HEADER_HEIGHT}
          listening={false}
          text={object.text}
          verticalAlign="middle"
          wrap="none"
          ellipsis
          width={object.w - 24}
          x={12}
          y={0}
        />
      )}
    </Group>
  )
})

interface CanvasConnectorProps {
  connector: ConnectorObject
  geometry: ConnectorGeometry
  activeTool: Tool
  selected: boolean
  showHandles: boolean
  editing: boolean
  viewportScale: number
  previewEndpoint: ConnectorPreview | null
  interactions: RefObject<CanvasInteractions | null>
}

const CanvasConnector = memo(function CanvasConnector({
  connector, geometry, activeTool, selected, showHandles, editing, viewportScale, previewEndpoint, interactions,
}: CanvasConnectorProps) {
  const [hovered, setHovered] = useState(false)
  const { start, end, bounds: connectorBounds } = geometry
  const startPoint = previewEndpoint?.endpointName === 'start' ? previewEndpoint.point : start
  const endPoint = previewEndpoint?.endpointName === 'end' ? previewEndpoint.point : end
  const emphasized = selected || (hovered && activeTool === 'select' && !editing)
  const points = [
    startPoint.x - connectorBounds.x,
    startPoint.y - connectorBounds.y,
    endPoint.x - connectorBounds.x,
    endPoint.y - connectorBounds.y,
  ]
  const route = routeConnector(connector.routing, { x: points[0]!, y: points[1]! }, { x: points[2]!, y: points[3]! },
    previewEndpoint?.endpointName === 'start' ? null : geometry.headings[0],
    previewEndpoint?.endpointName === 'end' ? null : geometry.headings[1])
  const lineWidth = (selected ? connector.strokeWidth + 1 : hovered ? connector.strokeWidth + 0.5 : connector.strokeWidth) / viewportScale
  const ink = emphasized ? SELECTION_INK : connector.stroke
  const headLength = (8 + connector.strokeWidth * 2) / viewportScale
  const headWidth = (7 + connector.strokeWidth * 1.6) / viewportScale
  const hitPadding = 12 / viewportScale
  const dash = dashPattern(connector.strokeStyle, connector.strokeWidth)?.map((value) => value / viewportScale)
  const finishBodyDrag = (event: KonvaEventObject<DragEvent>) => {
    if (!showHandles) return
    const dx = event.target.x()
    const dy = event.target.y()
    event.target.position({ x: 0, y: 0 })
    if (dx !== 0 || dy !== 0) interactions.current?.moveConnectorBody(connector.id, dx, dy)
  }

  return (
    <Group
      draggable={activeTool === 'select' && !editing && !showHandles}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDragEnd={(event) => {
        if (event.target === event.currentTarget) interactions.current?.finishDrag()
      }}
      onDragMove={(event) => {
        if (event.target === event.currentTarget) {
          const free = event.evt.ctrlKey || event.evt.metaKey
          const snapped = interactions.current?.moveDrag(connector.id, event.target.x(), event.target.y(), free)
          if (snapped) event.target.position(snapped)
        }
      }}
      onMouseUp={(event) => {
        if (event.target === event.currentTarget) interactions.current?.finishDrag()
      }}
      onMouseDown={(event) => {
        if (activeTool === 'select') interactions.current?.beginObjectDrag(connector, event, connectorBounds)
      }}
      x={connectorBounds.x}
      y={connectorBounds.y}
    >
      <Path
        dash={dash}
        data={route.d}
        draggable={showHandles && activeTool === 'select' && !editing}
        hitStrokeWidth={hitPadding}
        lineCap="round"
        lineJoin="round"
        onDragEnd={finishBodyDrag}
        stroke={ink}
        strokeWidth={lineWidth}
      />
      {connector.arrowHead === 'end' && (
        <Line
          closed
          fill={ink}
          lineJoin="round"
          listening={false}
          points={[lineWidth / 2, 0, -headLength, -headWidth / 2, -headLength * 0.82, 0, -headLength, headWidth / 2]}
          rotation={route.angle}
          stroke={ink}
          strokeWidth={1 / viewportScale}
          x={route.tip.x}
          y={route.tip.y}
        />
      )}
      {connector.text && (() => {
        const labelWidth = Math.min(200, connector.text.length * 7.4 + 18)
        const cx = route.mid.x
        const cy = route.mid.y
        return (
          <>
            <Rect cornerRadius={6} fill="#fffdf8" height={24} listening={false} shadowBlur={6} shadowColor="#2b2618"
              shadowOpacity={0.1} stroke="#e4ddd0" strokeWidth={1} width={labelWidth} x={cx - labelWidth / 2} y={cy - 12} />
            <Text align="center" ellipsis fill="#3b3550" fontFamily={BOARD_FONT} fontSize={13} height={24} listening={false}
              text={connector.text} verticalAlign="middle" width={labelWidth - 10} wrap="none" x={cx - labelWidth / 2 + 5} y={cy - 12} />
          </>
        )
      })()}
      {showHandles && (
        <>
          <Circle
            draggable
            fill={HANDLE_FILL}
            onMouseDown={(event) => { event.cancelBubble = true }}
            onDragEnd={(event) =>
              interactions.current?.endEndpoint(connector.id, 'start', {
                x: connectorBounds.x + event.target.x(),
                y: connectorBounds.y + event.target.y(),
              })
            }
            onDragMove={(event) =>
              interactions.current?.moveEndpoint(connector.id, 'start', {
                x: connectorBounds.x + event.target.x(),
                y: connectorBounds.y + event.target.y(),
              })
            }
            radius={5 / viewportScale}
            stroke={SELECTION_INK}
            strokeWidth={1.5 / viewportScale}
            x={startPoint.x - connectorBounds.x}
            y={startPoint.y - connectorBounds.y}
          />
          <Circle
            draggable
            fill={HANDLE_FILL}
            onMouseDown={(event) => { event.cancelBubble = true }}
            onDragEnd={(event) =>
              interactions.current?.endEndpoint(connector.id, 'end', {
                x: connectorBounds.x + event.target.x(),
                y: connectorBounds.y + event.target.y(),
              })
            }
            onDragMove={(event) =>
              interactions.current?.moveEndpoint(connector.id, 'end', {
                x: connectorBounds.x + event.target.x(),
                y: connectorBounds.y + event.target.y(),
              })
            }
            radius={5 / viewportScale}
            stroke={SELECTION_INK}
            strokeWidth={1.5 / viewportScale}
            x={endPoint.x - connectorBounds.x}
            y={endPoint.y - connectorBounds.y}
          />
        </>
      )}
    </Group>
  )
})

function normalizedBounds(start: WorldPoint, end: WorldPoint): Bounds {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    w: Math.abs(end.x - start.x),
    h: Math.abs(end.y - start.y),
  }
}

function transformedBounds(node: KonvaNode, object: BoxObject): Bounds {
  return {
    x: node.x(),
    y: node.y(),
    w: Math.max(MIN_OBJECT_SIZE, object.w * node.scaleX()),
    h: Math.max(MIN_OBJECT_SIZE, object.h * node.scaleY()),
  }
}

function textInset(object: BoxObject): number {
  return object.type === 'frame' ? 12 : OBJECT_TEXT_INSET
}

function editorArea(object: BoxObject): Bounds {
  if (object.type === 'rectangle') return objectTextArea(object)
  const inset = textInset(object)
  return { x: inset, y: inset, w: object.w - inset * 2, h: object.h - inset * 2 }
}

function unionBounds(items: readonly Bounds[]): Bounds {
  const x = Math.min(...items.map((item) => item.x)), y = Math.min(...items.map((item) => item.y))
  return {
    x, y,
    w: Math.max(...items.map((item) => item.x + item.w)) - x,
    h: Math.max(...items.map((item) => item.y + item.h)) - y,
  }
}

function DrawPreview({ bounds, tool, shape, viewportScale }: { bounds: Bounds; tool: Tool; shape?: ShapeKind; viewportScale: number }) {
  const common = {
    dash: [6 / viewportScale, 4 / viewportScale],
    fill: 'rgba(85, 70, 184, 0.07)',
    listening: false,
    stroke: SELECTION_INK,
    strokeWidth: 1.25 / viewportScale,
  }
  return (
    <Group listening={false} x={bounds.x} y={bounds.y}>
      {tool === 'ellipse' ? <Ellipse {...common} radiusX={bounds.w / 2} radiusY={bounds.h / 2} x={bounds.w / 2} y={bounds.h / 2} />
        : tool === 'rectangle' && !isRectLike(shape) ? <Path {...common} data={shapePath(shape, bounds.w, bounds.h)} />
        : <Rect {...common} cornerRadius={tool === 'rectangle' ? cornerRadius(shape, bounds.w, bounds.h) : 4} height={bounds.h} width={bounds.w} />}
      <Text
        fill={SELECTION_INK}
        fontFamily={BOARD_FONT}
        fontSize={11 / viewportScale}
        listening={false}
        text={`${Math.round(bounds.w)} × ${Math.round(bounds.h)}`}
        x={bounds.w + 6 / viewportScale}
        y={bounds.h + 4 / viewportScale}
      />
    </Group>
  )
}

function QuickConnectHandles({ object, viewportScale, interactions }: {
  object: BoxObject
  viewportScale: number
  interactions: RefObject<CanvasInteractions | null>
}) {
  const offset = 22 / viewportScale
  return (
    <>
      {SIDES.map((side) => {
        const anchor = SIDE_ANCHORS[side]
        const x = object.x + object.w * anchor.u + (anchor.u === 1 ? offset : anchor.u === 0 ? -offset : 0)
        const y = object.y + object.h * anchor.v + (anchor.v === 1 ? offset : anchor.v === 0 ? -offset : 0)
        return <QuickConnectHandle interactions={interactions} key={side} objectId={object.id} side={side} viewportScale={viewportScale} x={x} y={y} />
      })}
    </>
  )
}

function QuickConnectHandle({ objectId, side, x, y, viewportScale, interactions }: {
  objectId: string
  side: Side
  x: number
  y: number
  viewportScale: number
  interactions: RefObject<CanvasInteractions | null>
}) {
  const [hovered, setHovered] = useState(false)
  const radius = (hovered ? 9 : 7) / viewportScale
  const arm = 3.5 / viewportScale
  const ink = hovered ? HANDLE_FILL : SELECTION_INK
  return (
    <Group
      name={`quick-connect-${side}`}
      onMouseDown={(event) => interactions.current?.beginQuickConnect(objectId, side, event)}
      onMouseEnter={(event) => {
        setHovered(true)
        const container = event.target.getStage()?.container()
        if (container) container.style.cursor = 'pointer'
      }}
      onMouseLeave={(event) => {
        setHovered(false)
        const container = event.target.getStage()?.container()
        if (container) container.style.cursor = ''
      }}
      x={x}
      y={y}
    >
      <Circle
        fill={hovered ? SELECTION_INK : HANDLE_FILL}
        radius={radius}
        shadowBlur={4 / viewportScale}
        shadowColor="#302c21"
        shadowOpacity={0.15}
        stroke={SELECTION_INK}
        strokeWidth={1.25 / viewportScale}
      />
      <Line listening={false} points={[-arm, 0, arm, 0]} stroke={ink} strokeWidth={1.5 / viewportScale} />
      <Line listening={false} points={[0, -arm, 0, arm]} stroke={ink} strokeWidth={1.5 / viewportScale} />
    </Group>
  )
}

function editorLabel(object: BoxObject): string {
  switch (object.type) {
    case 'sticky': return 'Edit sticky note text'
    case 'rectangle': return 'Edit rectangle text'
    case 'ellipse': return 'Edit ellipse text'
    case 'text': return 'Edit text'
    case 'frame': return 'Edit frame title'
  }
}
