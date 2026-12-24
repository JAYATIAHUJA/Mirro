import { useEffect, useRef, useState } from 'react'
import { Group, Layer, Rect, Stage, Text } from 'react-konva'
import type { KonvaEventObject } from 'konva/lib/Node'
import type { Stage as KonvaStage } from 'konva/lib/Stage'
import type { BoardState, StickyNote } from './model'
import { screenToWorld, zoomAtPoint, type Viewport } from './coordinates'
import type { Tool } from './BoardToolbar'

const NOTE_FILL = '#f6e8b6'
const NOTE_HINT = 'Double-click to add a thought'

interface BoardCanvasProps {
  board: BoardState
  activeTool: Tool
  selectedNoteId: string | null
  viewport: Viewport
  onCreateNote: (point: { x: number; y: number }) => void
  onMoveNote: (id: string, point: { x: number; y: number }) => void
  onSelectNote: (id: string | null) => void
  onTextChange: (id: string, text: string) => void
  onViewportChange: (viewport: Viewport) => void
}

export function BoardCanvas({
  board,
  activeTool,
  selectedNoteId,
  viewport,
  onCreateNote,
  onMoveNote,
  onSelectNote,
  onTextChange,
  onViewportChange,
}: BoardCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const editingNote = board.notes.find((note) => note.id === editingNoteId)

  useEffect(() => {
    const element = canvasRef.current
    if (!element) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      setDimensions({
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      })
    })

    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const createAtPointer = (stage: KonvaStage) => {
    if (activeTool !== 'sticky') return
    const pointer = stage.getPointerPosition()
    if (!pointer) return
    onCreateNote(screenToWorld(pointer, viewport))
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

  return (
    <div
      aria-label="Mirro whiteboard canvas"
      className={`canvas-grid absolute inset-0 ${activeTool === 'hand' ? 'cursor-grab active:cursor-grabbing' : activeTool === 'sticky' ? 'cursor-crosshair' : 'cursor-default'}`}
      ref={canvasRef}
      role="region"
      style={{
        backgroundSize: `${24 * viewport.scale}px ${24 * viewport.scale}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
    >
      {dimensions.width > 0 && dimensions.height > 0 && (
        <Stage
          draggable={activeTool === 'hand'}
          height={dimensions.height}
          onClick={(event) => {
            if (event.target === event.target.getStage() && activeTool === 'select') {
              onSelectNote(null)
            }
          }}
          onDragMove={(event) => {
            if (event.target === event.currentTarget) {
              handleStageDrag(event.target as KonvaStage)
            }
          }}
          onDragEnd={(event) => {
            if (event.target === event.currentTarget) {
              handleStageDrag(event.target as KonvaStage)
            }
          }}
          onMouseDown={(event) => {
            const stage = event.target.getStage()
            if (stage && event.target === stage) createAtPointer(stage)
          }}
          onWheel={handleWheel}
          scaleX={viewport.scale}
          scaleY={viewport.scale}
          width={dimensions.width}
          x={viewport.x}
          y={viewport.y}
        >
          <Layer>
            {board.notes.map((note) => (
              <CanvasNote
                activeTool={activeTool}
                key={note.id}
                note={note}
                onDoubleClick={() => {
                  onSelectNote(note.id)
                  setEditingNoteId(note.id)
                }}
                onMove={(point) => onMoveNote(note.id, point)}
                onSelect={() => onSelectNote(note.id)}
                selected={selectedNoteId === note.id}
              />
            ))}
          </Layer>
        </Stage>
      )}
      {editingNote && (
        <textarea
          aria-label="Edit sticky note"
          autoFocus
          className="note-editor"
          onBlur={() => setEditingNoteId(null)}
          onChange={(event) => onTextChange(editingNote.id, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.currentTarget.blur()
            }
          }}
          placeholder={NOTE_HINT}
          style={{
            left: viewport.x + editingNote.x * viewport.scale + 15 * viewport.scale,
            top: viewport.y + editingNote.y * viewport.scale + 15 * viewport.scale,
            width: (editingNote.width - 30) * viewport.scale,
            height: (editingNote.height - 30) * viewport.scale,
            fontSize: Math.max(11, 15 * viewport.scale),
          }}
          value={editingNote.text}
        />
      )}
    </div>
  )
}

interface CanvasNoteProps {
  note: StickyNote
  activeTool: Tool
  selected: boolean
  onSelect: () => void
  onDoubleClick: () => void
  onMove: (point: { x: number; y: number }) => void
}

function CanvasNote({
  note,
  activeTool,
  selected,
  onSelect,
  onDoubleClick,
  onMove,
}: CanvasNoteProps) {
  const isDraggable = activeTool === 'select'

  return (
    <Group
      draggable={isDraggable}
      onClick={() => {
        if (activeTool === 'select') onSelect()
      }}
      onDblClick={onDoubleClick}
      onDragEnd={(event) => onMove({ x: event.target.x(), y: event.target.y() })}
      x={note.x}
      y={note.y}
    >
      <Rect
        cornerRadius={9}
        fill={NOTE_FILL}
        height={note.height}
        shadowBlur={selected ? 18 : 12}
        shadowColor="#403717"
        shadowOffset={{ x: 0, y: 4 }}
        shadowOpacity={selected ? 0.13 : 0.09}
        stroke={selected ? '#655fd1' : '#e5d7a8'}
        strokeWidth={selected ? 2 : 1}
        width={note.width}
      />
      <Text
        fill={note.text ? '#38362e' : '#827a65'}
        fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
        fontSize={15}
        height={note.height - 30}
        listening={false}
        lineHeight={1.45}
        text={note.text || NOTE_HINT}
        width={note.width - 30}
        x={15}
        y={15}
      />
    </Group>
  )
}
