import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  Arrow,
  Circle,
  Ellipse,
  Group,
  Layer,
  Line,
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
  getConnectorPoints,
  getEndpointPoint,
  getMarqueeSelection,
  getObjectBounds,
  findPerimeterAnchor,
  type Bounds,
  type WorldPoint,
} from './geometry'
import { screenToWorld, zoomAtPoint, type Viewport } from './coordinates'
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

const NOTE_HINT = 'Double-click to add a thought'
const OBJECT_TEXT_INSET = 14
const CONNECTOR_BIND_DISTANCE = 24
const SELECTION_INK = '#5546b8'
const HANDLE_FILL = '#fffdfa'
const BOARD_FONT = 'system-ui, "Segoe UI", sans-serif'

interface BoardCanvasProps {
  board: BoardState
  interactive: boolean
  activeTool: Tool
  selectedIds: string[]
  viewport: Viewport
  onCreateObject: (tool: Tool, point: WorldPoint) => string
  onCreateConnector: (start: ConnectorEndpoint, end: ConnectorEndpoint, arrow: boolean) => string
  onMoveObjects: (ids: string[], dx: number, dy: number) => void
  onResizeObject: (id: string, bounds: Bounds) => void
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

interface DragPreview {
  ids: string[]
  dx: number
  dy: number
}

interface ConnectorPreview {
  id: string
  endpointName: 'start' | 'end'
  point: WorldPoint
}

interface ResizePreview {
  id: string
  bounds: Bounds
}

export function BoardCanvas({
  board,
  interactive,
  activeTool,
  selectedIds,
  viewport,
  onCreateObject,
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
  const dragOrigin = useRef<{ id: string; ids: string[]; x: number; y: number } | null>(null)
  const marqueeGesture = useRef<MarqueeGesture | null>(null)
  const connectorGesture = useRef<MarqueeGesture | null>(null)
  const pendingTextEdit = useRef<string | null>(null)
  const didMarquee = useRef(false)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [editingObjectId, setEditingObjectId] = useState<string | null>(null)
  const [marquee, setMarquee] = useState<Bounds | null>(null)
  const [connectorDraft, setConnectorDraft] = useState<MarqueeGesture | null>(null)
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null)
  const [connectorPreview, setConnectorPreview] = useState<ConnectorPreview | null>(null)
  const [resizePreview, setResizePreview] = useState<ResizePreview | null>(null)
  const editingObject = board.objects.find((object) => object.id === editingObjectId)
  const busy = Boolean(editingObject || marquee || dragPreview || connectorPreview || resizePreview)
  useLayoutEffect(() => onBusyChange(busy), [busy, onBusyChange])
  const selectedObject = selectedIds.length === 1
    ? board.objects.find((object) => object.id === selectedIds[0])
    : undefined

  useEffect(() => {
    const element = canvasRef.current
    if (!element) return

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
    didMarquee.current = false
    groupRefs.current.forEach((node) => node.stopDrag())
    transformerRef.current?.stopTransform()
    setMarquee(null)
    setConnectorDraft(null)
    setDragPreview(null)
    setConnectorPreview(null)
    setResizePreview(null)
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
    for (const object of board.objects) {
      if (!isBoxObject(object) || object.type === 'frame' || object.type === 'text') continue
      const anchor = findPerimeterAnchor(object, point)
      const candidate = getEndpointPoint({ kind: 'bound', targetId: object.id, anchor }, board.objects)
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
    const nextIds = selectedIds.includes(object.id)
      ? selectedIds
      : selectObject(object.id, event.evt.shiftKey)
    if (event.evt.shiftKey && selectedIds.includes(object.id)) {
      onSelect(selectedIds.filter((id) => id !== object.id))
      return
    }
    const ids = getMovementIds(board, nextIds)
    dragOrigin.current = { id: object.id, ids, x: position.x, y: position.y }
  }

  const handleWheel = (event: KonvaEventObject<WheelEvent>) => {
    event.evt.preventDefault()
    const stage = event.target.getStage()
    const pointer = stage?.getPointerPosition()
    if (!pointer) return
    const factor = event.evt.deltaY > 0 ? 1 / 1.08 : 1.08
    onViewportChange(zoomAtPoint(viewport, pointer, viewport.scale * factor))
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
    } else if (activeTool !== 'hand') {
      const id = onCreateObject(activeTool, point)
      onSelect([id])
      if (activeTool === 'text') pendingTextEdit.current = id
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

  const updateCanvasGesture = (stage: KonvaStage) => {
    const point = worldPointer(stage)
    if (!point) return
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

  const finishCanvasGesture = (stage: KonvaStage) => {
    const point = worldPointer(stage)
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
    if (lineGesture && point && Math.hypot(point.x - lineGesture.start.x, point.y - lineGesture.start.y) > 8 / viewport.scale) {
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

  const finishDrag = () => {
    const origin = dragOrigin.current
    const preview = dragPreview
    if (origin && preview && (preview.dx !== 0 || preview.dy !== 0)) {
      onMoveObjects(origin.ids, preview.dx, preview.dy)
    }
    dragOrigin.current = null
    setDragPreview(null)
  }

  const resizeSelected = () => {
    const object = selectedObject
    if (!object || !isBoxObject(object)) return
    const node = transformerRef.current?.nodes()[0]
    if (!node) return

    const bounds = transformedBounds(node, object)
    node.scaleX(1)
    node.scaleY(1)
    onResizeObject(object.id, bounds)
    setResizePreview(null)
  }

  const changeConnectorEndpoint = (
    connector: ConnectorObject,
    endpointName: 'start' | 'end',
    point: WorldPoint,
  ) => {
    onConnectorEndpointChange(connector.id, endpointName, endpointAt(point))
    setConnectorPreview(null)
  }

  const boxObjects = board.objects.filter((object): object is BoxObject => isBoxObject(object))
  const displayObjects = board.objects.map((object) => {
    if (!isBoxObject(object)) return object
    if (resizePreview?.id === object.id) return { ...object, ...resizePreview.bounds }
    if (dragPreview?.ids.includes(object.id)) {
      return { ...object, x: object.x + dragPreview.dx, y: object.y + dragPreview.dy }
    }
    return object
  })
  const renderBox = (object: BoxObject) => (
    <CanvasBox
      activeTool={activeTool}
      editing={editingObjectId !== null}
      key={object.id}
      object={object}
      onDoubleClick={() => {
        onSelect([object.id])
        setEditingObjectId(object.id)
      }}
      onDragEnd={finishDrag}
      onDragMove={(id, x, y) => {
        const origin = dragOrigin.current
        if (origin?.id === id) setDragPreview({ ids: origin.ids, dx: x - origin.x, dy: y - origin.y })
      }}
      onMouseDown={(event, point) => beginObjectDrag(object, event, point)}
      onConnectorStart={beginConnectorFromObject}
      selected={selectedIds.includes(object.id)}
      setRef={setGroupRef}
      viewportScale={viewport.scale}
      preview={dragPreview}
    />
  )
  const renderConnector = (connector: ConnectorObject) => (
    <CanvasConnector
      activeTool={activeTool}
      connector={connector}
      editing={editingObjectId !== null}
      key={connector.id}
      objects={displayObjects}
      onDragEnd={finishDrag}
      onDragMove={(id, x, y) => {
        const origin = dragOrigin.current
        if (origin?.id === id) setDragPreview({ ids: origin.ids, dx: x - origin.x, dy: y - origin.y })
      }}
      onBodyMove={(id, dx, dy) => {
        dragOrigin.current = null
        setDragPreview(null)
        onMoveObjects([id], dx, dy)
      }}
      onEndpointDragMove={(endpointName, point) =>
        setConnectorPreview({ id: connector.id, endpointName, point })
      }
      onEndpointDragEnd={(endpointName, point) =>
        changeConnectorEndpoint(connector, endpointName, point)
      }
      onMouseDown={(event, point) => beginObjectDrag(connector, event, point)}
      preview={dragPreview}
      previewEndpoint={connectorPreview?.id === connector.id ? connectorPreview : null}
      selected={selectedIds.includes(connector.id)}
      showHandles={selectedIds.length === 1 && selectedIds[0] === connector.id}
      viewportScale={viewport.scale}
    />
  )

  return (
    <div
      aria-label="Mirro whiteboard canvas"
      aria-keyshortcuts="V H Space N R O T"
      className={`canvas-grid absolute inset-0 ${interactive ? '' : 'pointer-events-none'} ${activeTool === 'hand' ? 'cursor-grab active:cursor-grabbing' : activeTool === 'sticky' || activeTool === 'rectangle' || activeTool === 'ellipse' || activeTool === 'text' || activeTool === 'frame' || activeTool === 'connector' || activeTool === 'arrow' ? 'cursor-crosshair' : 'cursor-default'}`}
      ref={canvasRef}
      role="region"
      tabIndex={interactive ? 0 : -1}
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
            if (stage) updateCanvasGesture(stage)
          }}
          onMouseUp={(event) => {
            const stage = event.target.getStage()
            if (stage) finishCanvasGesture(stage)
          }}
          onWheel={handleWheel}
          scaleX={viewport.scale}
          scaleY={viewport.scale}
          width={dimensions.width}
          x={viewport.x}
          y={viewport.y}
        >
          <Layer>
            {boxObjects.filter((object) => object.type === 'frame').map(renderBox)}
            {board.objects
              .filter((object) => object.type !== 'frame')
              .map((object) => object.type === 'connector' ? renderConnector(object) : renderBox(object))}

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

            {selectedObject &&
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
                enabledAnchors={['top-left', 'top-center', 'top-right', 'middle-left', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']}
                keepRatio={false}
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
          </Layer>
        </Stage>
      )}

      {editingObject && isBoxObject(editingObject) && (
        <textarea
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
          placeholder={editingObject.type === 'sticky' ? NOTE_HINT : ''}
          style={{
            left: viewport.x + (editingObject.x + textInset(editingObject)) * viewport.scale,
            top: viewport.y + (editingObject.y + textInset(editingObject)) * viewport.scale,
            width: Math.max(24, (editingObject.w - textInset(editingObject) * 2) * viewport.scale),
            height: Math.max(24, (editingObject.h - textInset(editingObject) * 2) * viewport.scale),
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
  preview: DragPreview | null
  setRef: (id: string, node: KonvaGroup | null) => void
  onMouseDown: (event: KonvaEventObject<MouseEvent>, point: WorldPoint) => void
  onConnectorStart: (event: KonvaEventObject<MouseEvent>) => void
  onDoubleClick: () => void
  onDragMove: (id: string, x: number, y: number) => void
  onDragEnd: () => void
}

function CanvasBox({
  object,
  activeTool,
  selected,
  editing,
  viewportScale,
  preview,
  setRef,
  onMouseDown,
  onConnectorStart,
  onDoubleClick,
  onDragMove,
  onDragEnd,
}: CanvasBoxProps) {
  const [hovered, setHovered] = useState(false)
  const offsetX = preview?.ids.includes(object.id) ? preview.dx : 0
  const offsetY = preview?.ids.includes(object.id) ? preview.dy : 0
  const draggable = activeTool === 'select' && !editing
  const emphasized = selected || (hovered && activeTool === 'select' && !editing)
  const visualText = object.text || (object.type === 'sticky' ? NOTE_HINT : '')
  const textOpacity = object.text || object.type === 'sticky' ? 1 : 0.82

  return (
    <Group
      draggable={draggable}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDblClick={() => {
        onDoubleClick()
      }}
      onDragEnd={(event) => {
        if (event.target === event.currentTarget) onDragEnd()
      }}
      onDragMove={(event) => {
        if (event.target === event.currentTarget) {
          onDragMove(object.id, event.target.x(), event.target.y())
        }
      }}
      onMouseUp={(event) => {
        if (event.target === event.currentTarget) onDragEnd()
      }}
      onMouseDown={(event) => {
        if (activeTool === 'select') onMouseDown(event, { x: object.x, y: object.y })
        else onConnectorStart(event)
      }}
      ref={(node) => setRef(object.id, node)}
      x={object.x + offsetX}
      y={object.y + offsetY}
    >
      {object.type === 'sticky' && (
        <Rect
          cornerRadius={4}
          fill={object.fill}
          height={object.h}
          shadowBlur={7}
          shadowColor="#302c21"
          shadowOffset={{ x: 0, y: 2 }}
          shadowOpacity={0.1}
          stroke={emphasized ? SELECTION_INK : object.stroke}
          strokeWidth={emphasized ? 1.35 / viewportScale : object.strokeWidth}
          width={object.w}
        />
      )}
      {object.type === 'rectangle' && (
        <Rect
          fill={object.fill}
          height={object.h}
          stroke={emphasized ? SELECTION_INK : object.stroke}
          strokeWidth={emphasized ? 1.35 / viewportScale : object.strokeWidth}
          width={object.w}
        />
      )}
      {object.type === 'ellipse' && (
        <Ellipse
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
          fill={object.text ? object.textColor : '#827a65'}
          fontFamily={BOARD_FONT}
          fontSize={object.fontSize}
          height={Math.max(1, object.h - textInset(object) * 2)}
          listening={false}
          lineHeight={1.4}
          opacity={textOpacity}
          text={visualText}
          verticalAlign={object.type === 'sticky' ? 'top' : 'middle'}
          width={Math.max(1, object.w - textInset(object) * 2)}
          x={textInset(object)}
          y={textInset(object)}
        />
      )}
      {object.type === 'text' && (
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
}

interface CanvasConnectorProps {
  connector: ConnectorObject
  objects: CanvasObject[]
  activeTool: Tool
  selected: boolean
  showHandles: boolean
  editing: boolean
  viewportScale: number
  preview: DragPreview | null
  previewEndpoint: ConnectorPreview | null
  onMouseDown: (event: KonvaEventObject<MouseEvent>, point: WorldPoint) => void
  onDragMove: (id: string, x: number, y: number) => void
  onDragEnd: () => void
  onBodyMove: (id: string, dx: number, dy: number) => void
  onEndpointDragMove: (endpointName: 'start' | 'end', point: WorldPoint) => void
  onEndpointDragEnd: (endpointName: 'start' | 'end', point: WorldPoint) => void
}

function CanvasConnector({
  connector,
  objects,
  activeTool,
  selected,
  showHandles,
  editing,
  viewportScale,
  preview,
  previewEndpoint,
  onMouseDown,
  onDragMove,
  onDragEnd,
  onBodyMove,
  onEndpointDragMove,
  onEndpointDragEnd,
}: CanvasConnectorProps) {
  const [hovered, setHovered] = useState(false)
  const [start, end] = getConnectorPoints(connector, objects)
  const startPoint = previewEndpoint?.endpointName === 'start'
    ? previewEndpoint.point
    : start
  const endPoint = previewEndpoint?.endpointName === 'end'
    ? previewEndpoint.point
    : end
  const offsetX = preview?.ids.includes(connector.id) ? preview.dx : 0
  const offsetY = preview?.ids.includes(connector.id) ? preview.dy : 0
  const connectorBounds = getObjectBounds(connector, objects)
  const emphasized = selected || (hovered && activeTool === 'select' && !editing)
  const points = [
    startPoint.x - connectorBounds.x,
    startPoint.y - connectorBounds.y,
    endPoint.x - connectorBounds.x,
    endPoint.y - connectorBounds.y,
  ]
  const hitPadding = 12 / viewportScale
  const finishBodyDrag = (event: KonvaEventObject<DragEvent>) => {
    if (!showHandles) return
    const dx = event.target.x()
    const dy = event.target.y()
    event.target.position({ x: 0, y: 0 })
    if (dx !== 0 || dy !== 0) onBodyMove(connector.id, dx, dy)
  }

  return (
    <Group
      draggable={activeTool === 'select' && !editing && !showHandles}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDragEnd={(event) => {
        if (event.target === event.currentTarget) onDragEnd()
      }}
      onDragMove={(event) => {
        if (event.target === event.currentTarget) {
          onDragMove(connector.id, event.target.x(), event.target.y())
        }
      }}
      onMouseUp={(event) => {
        if (event.target === event.currentTarget) onDragEnd()
      }}
      onMouseDown={(event) => {
        if (activeTool === 'select') onMouseDown(event, connectorBounds)
      }}
      x={connectorBounds.x + offsetX}
      y={connectorBounds.y + offsetY}
    >
      {connector.arrowHead === 'end' ? (
        <Arrow
          draggable={showHandles && activeTool === 'select' && !editing}
          hitStrokeWidth={hitPadding}
          onDragEnd={finishBodyDrag}
          pointerAtBeginning={false}
          pointerLength={10 / viewportScale}
          pointerWidth={9 / viewportScale}
          points={points}
          stroke={emphasized ? SELECTION_INK : connector.stroke}
          strokeWidth={(selected ? connector.strokeWidth + 1 : hovered ? connector.strokeWidth + 0.5 : connector.strokeWidth) / viewportScale}
        />
      ) : (
        <Line
          draggable={showHandles && activeTool === 'select' && !editing}
          hitStrokeWidth={hitPadding}
          onDragEnd={finishBodyDrag}
          points={points}
          stroke={emphasized ? SELECTION_INK : connector.stroke}
          strokeWidth={(selected ? connector.strokeWidth + 1 : hovered ? connector.strokeWidth + 0.5 : connector.strokeWidth) / viewportScale}
        />
      )}
      {showHandles && (
        <>
          <Circle
            draggable
            fill={HANDLE_FILL}
            onMouseDown={(event) => { event.cancelBubble = true }}
            onDragEnd={(event) =>
              onEndpointDragEnd('start', {
                x: connectorBounds.x + event.target.x(),
                y: connectorBounds.y + event.target.y(),
              })
            }
            onDragMove={(event) =>
              onEndpointDragMove('start', {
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
              onEndpointDragEnd('end', {
                x: connectorBounds.x + event.target.x(),
                y: connectorBounds.y + event.target.y(),
              })
            }
            onDragMove={(event) =>
              onEndpointDragMove('end', {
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
}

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

function editorLabel(object: BoxObject): string {
  switch (object.type) {
    case 'sticky': return 'Edit sticky note text'
    case 'rectangle': return 'Edit rectangle text'
    case 'ellipse': return 'Edit ellipse text'
    case 'text': return 'Edit text'
    case 'frame': return 'Edit frame title'
  }
}
