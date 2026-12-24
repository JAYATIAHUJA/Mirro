import { useReducer, useState } from 'react'
import { Icon } from './components/Icon'
import { BoardCanvas } from './features/board/BoardCanvas'
import { BoardToolbar, type Tool } from './features/board/BoardToolbar'
import {
  boardReducer,
  COLOR_SWATCHES,
  createInitialBoard,
  getMovementIds,
  TEXT_COLORS,
  type BoardAction,
  type CanvasObject,
  type ConnectorEndpoint,
  type ObjectStylePatch,
} from './features/board/model'
import {
  getConnectorPoints,
  type Bounds,
  type WorldPoint,
} from './features/board/geometry'
import { clearSavedBoard, loadBoard, saveBoard } from './features/board/boardStorage'
import type { Viewport } from './features/board/coordinates'
import { ZoomControls } from './features/board/ZoomControls'

export default function App() {
  const [initialLoad] = useState(loadBoard)
  const [board, dispatch] = useReducer(boardReducer, initialLoad.board)
  const [activeTool, setActiveTool] = useState<Tool>('select')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const [needsRecovery, setNeedsRecovery] = useState(initialLoad.error !== null)
  const [storageError, setStorageError] = useState<string | null>(initialLoad.error)
  const [hasSaved, setHasSaved] = useState(initialLoad.hasStoredBoard && initialLoad.error === null)
  const selectedObject = selectedIds.length === 1
    ? board.objects.find((object) => object.id === selectedIds[0])
    : undefined

  const updateBoards = (actions: BoardAction[]) => {
    const nextBoard = actions.reduce(boardReducer, board)
    actions.forEach(dispatch)
    if (!needsRecovery) {
      const error = saveBoard(nextBoard)
      setStorageError(error)
      if (!error) setHasSaved(true)
    }
  }

  const updateBoard = (action: BoardAction) => updateBoards([action])

  const createObject = (tool: Tool, point: WorldPoint): string => {
    const id = crypto.randomUUID()
    const style = {
      fill: '#f6e8b6',
      stroke: '#e5d7a8',
      strokeWidth: 1,
      textColor: '#28272e',
      fontSize: 15,
      textAlign: 'left' as const,
    }
    let object: CanvasObject

    switch (tool) {
      case 'sticky':
        object = { ...style, id, type: 'sticky', x: point.x, y: point.y, w: 220, h: 160, text: '' }
        break
      case 'rectangle':
        object = {
          ...style,
          id,
          type: 'rectangle',
          x: point.x,
          y: point.y,
          w: 180,
          h: 120,
          text: '',
          fill: '#fffefa',
          stroke: '#aaa6b4',
        }
        break
      case 'ellipse':
        object = {
          ...style,
          id,
          type: 'ellipse',
          x: point.x,
          y: point.y,
          w: 180,
          h: 120,
          text: '',
          fill: '#fffefa',
          stroke: '#aaa6b4',
        }
        break
      case 'text':
        object = {
          id,
          type: 'text',
          x: point.x,
          y: point.y,
          w: 240,
          h: 64,
          text: 'Text',
          textColor: '#28272e',
          fontSize: 20,
          textAlign: 'left',
        }
        break
      case 'frame':
        object = {
          ...style,
          id,
          type: 'frame',
          x: point.x,
          y: point.y,
          w: 480,
          h: 320,
          text: 'Frame',
          fill: '#fffefa',
          stroke: '#aaa6b4',
        }
        break
      case 'select':
      case 'hand':
      case 'connector':
      case 'arrow':
        throw new Error(`Tool ${tool} does not create a box object.`)
    }

    updateBoard({ type: 'object/added', object })
    return id
  }

  const createConnector = (
    start: ConnectorEndpoint,
    end: ConnectorEndpoint,
    arrow: boolean,
  ): string => {
    const id = crypto.randomUUID()
    updateBoard({
      type: 'object/added',
      object: {
        id,
        type: 'connector',
        text: '',
        start,
        end,
        stroke: '#5953c8',
        strokeWidth: 2,
        arrowHead: arrow ? 'end' : 'none',
      },
    })
    return id
  }

  const moveObjects = (ids: string[], dx: number, dy: number) => {
    const movingIds = new Set(getMovementIds(board, ids))
    const actions: BoardAction[] = []
    for (const object of board.objects) {
      if (object.type !== 'connector' || !movingIds.has(object.id)) continue
      const [startPoint, endPoint] = getConnectorPoints(object, board.objects)
      for (const [endpointName, endpoint, resolved] of [
        ['start', object.start, startPoint],
        ['end', object.end, endPoint],
      ] as const) {
        if (endpoint.kind === 'bound' && !movingIds.has(endpoint.targetId)) {
          actions.push({
            type: 'connector/endpointChanged',
            id: object.id,
            endpointName,
            endpoint: { kind: 'free', x: resolved.x, y: resolved.y },
          })
        }
      }
    }
    actions.push({ type: 'objects/moved', ids, dx, dy })
    updateBoards(actions)
  }

  const resizeObject = (id: string, bounds: Bounds) => {
    updateBoard({ type: 'object/geometryChanged', id, ...bounds })
  }

  const replaceUnreadableBoard = () => {
    const error = clearSavedBoard()
    if (error) {
      setStorageError(error)
      return
    }

    const freshBoard = createInitialBoard()
    dispatch({ type: 'board/reset' })
    setSelectedIds([])
    setViewport({ x: 0, y: 0, scale: 1 })
    setNeedsRecovery(false)
    const saveError = saveBoard(freshBoard)
    setStorageError(saveError)
    setHasSaved(saveError === null)
  }

  const applyStyle = (style: ObjectStylePatch) => {
    if (selectedObject) updateBoard({ type: 'object/styleChanged', id: selectedObject.id, style })
  }

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-canvas text-ink">
      <BoardCanvas
        activeTool={activeTool}
        board={board}
        onConnectorEndpointChange={(id, endpointName, endpoint) =>
          updateBoard({ type: 'connector/endpointChanged', id, endpointName, endpoint })
        }
        onCreateConnector={createConnector}
        onCreateObject={createObject}
        onMoveObjects={moveObjects}
        onResizeObject={resizeObject}
        onSelect={setSelectedIds}
        onTextChange={(id, text) => updateBoard({ type: 'object/textChanged', id, text })}
        onViewportChange={setViewport}
        selectedIds={selectedIds}
        viewport={viewport}
      />

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between p-4 sm:p-5">
        <div className="pointer-events-auto flex h-12 items-center gap-3 rounded-2xl border border-line bg-panel px-3 shadow-toolbar">
          <div
            aria-hidden="true"
            className="flex h-7 w-7 items-center justify-center rounded-[9px] bg-accent text-[13px] font-bold tracking-tight text-white"
          >
            M
          </div>
          <span aria-hidden="true" className="h-5 w-px bg-line" />
          <label className="sr-only" htmlFor="board-title">Board title</label>
          <input
            autoComplete="off"
            className="w-36 border-0 bg-transparent text-sm font-semibold tracking-[-0.01em] text-ink outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-accent/40 sm:w-48"
            id="board-title"
            maxLength={80}
            onBlur={() => {
              if (!board.title.trim()) updateBoard({ type: 'board/titleChanged', title: 'Untitled board' })
            }}
            onChange={(event) => updateBoard({ type: 'board/titleChanged', title: event.target.value })}
            value={board.title}
          />
        </div>

        <div aria-live="polite" className="pointer-events-auto mt-1 flex min-h-9 items-center gap-1.5 rounded-xl border border-line/80 bg-panel/90 px-2.5 text-[11px] font-medium text-muted shadow-sm backdrop-blur">
          <Icon
            className={`h-3.5 w-3.5 ${storageError ? 'text-amber-700' : hasSaved ? 'text-emerald-700' : 'text-muted'}`}
            name={storageError ? 'warning' : hasSaved ? 'check' : 'sticky'}
          />
          <span>{storageError ? 'Not saved locally' : hasSaved ? 'Saved on this device' : 'Local board'}</span>
        </div>
      </header>

      <BoardToolbar activeTool={activeTool} onChange={setActiveTool} />
      {selectedObject && (
        <ObjectStyleToolbar object={selectedObject} onChange={applyStyle} />
      )}
      <ZoomControls onChange={setViewport} viewport={viewport} />

      {needsRecovery && (
        <div
          aria-live="assertive"
          className="absolute inset-0 z-30 flex items-start justify-center bg-ink/10 px-4 pt-20 backdrop-blur-[1px]"
        >
          <div
            className="flex max-w-[min(34rem,calc(100vw-2rem))] items-center gap-3 rounded-xl border border-amber-300 bg-white px-4 py-3 text-sm shadow-toolbar"
            role="alert"
          >
            <Icon className="h-4 w-4 shrink-0 text-amber-700" name="warning" />
            <div className="min-w-0">
              <p className="font-semibold text-ink">Saved board could not be loaded</p>
              <p className="mt-0.5 truncate text-xs text-muted" title={storageError ?? undefined}>
                {storageError}
              </p>
            </div>
            <button
              className="shrink-0 rounded-lg bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
              onClick={replaceUnreadableBoard}
              type="button"
            >
              Start fresh
            </button>
          </div>
        </div>
      )}
    </main>
  )
}

interface ObjectStyleToolbarProps {
  object: CanvasObject
  onChange: (style: ObjectStylePatch) => void
}

function ObjectStyleToolbar({ object, onChange }: ObjectStyleToolbarProps) {
  const hasFill = object.type !== 'connector' && object.type !== 'text'
  const hasText = object.type !== 'connector'
  const currentFill = object.type === 'connector' || object.type === 'text' ? undefined : object.fill
  const currentStroke = object.type === 'connector'
    ? object.stroke
    : object.type === 'text' ? undefined : object.stroke
  const currentTextColor = object.type === 'connector' ? undefined : object.textColor
  const borderWidth = object.type === 'text' ? 1 : object.strokeWidth

  return (
    <section
      aria-label="Object formatting"
      className="absolute left-1/2 top-[5.25rem] z-20 flex max-w-[calc(100vw-10rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-xl border border-line bg-panel/95 px-2.5 py-2 shadow-toolbar backdrop-blur"
    >
      {hasFill && (
        <div aria-label="Fill color" className="flex items-center gap-1" role="group">
          {COLOR_SWATCHES.map((swatch) => (
            <button
              aria-label={`Set fill ${swatch.name}`}
              aria-pressed={currentFill === swatch.value}
              className={`h-6 w-6 rounded-full border transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${currentFill === swatch.value ? 'ring-2 ring-accent ring-offset-1' : 'border-black/10'}`}
              key={swatch.value}
              onClick={() => onChange({ fill: swatch.value })}
              style={{ backgroundColor: swatch.value }}
              title={swatch.name}
              type="button"
            />
          ))}
        </div>
      )}
      {currentStroke && (
        <>
          <span aria-hidden="true" className="h-6 w-px bg-line" />
          <div aria-label="Border color" className="flex items-center gap-1" role="group">
            {TEXT_COLORS.map((color) => (
              <button
                aria-label={`Set border ${color}`}
                aria-pressed={currentStroke === color}
                className={`h-5 w-5 rounded-full border border-black/10 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${currentStroke === color ? 'ring-2 ring-accent ring-offset-1' : ''}`}
                key={color}
                onClick={() => onChange({ stroke: color })}
                style={{ backgroundColor: color }}
                type="button"
              />
            ))}
          </div>
          <input
            aria-label={object.type === 'connector' ? 'Line width' : 'Border width'}
            className="h-1 w-16 accent-accent"
            max={6}
            min={1}
            onChange={(event) => onChange({ strokeWidth: Number(event.target.value) })}
            title={object.type === 'connector' ? 'Line width' : 'Border width'}
            type="range"
            value={borderWidth}
          />
        </>
      )}
      {hasText && (
        <>
          <span aria-hidden="true" className="h-6 w-px bg-line" />
          <div aria-label="Text color" className="flex items-center gap-1" role="group">
            {TEXT_COLORS.map((color) => (
              <button
                aria-label={`Set text color ${color}`}
                aria-pressed={currentTextColor === color}
                className={`h-5 w-5 rounded-full border border-black/10 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${object.textColor === color ? 'ring-2 ring-accent ring-offset-1' : ''}`}
                key={color}
                onClick={() => onChange({ textColor: color })}
                style={{ backgroundColor: color }}
                type="button"
              />
            ))}
          </div>
          <select
            aria-label="Text size"
            className="h-8 rounded-lg border border-line bg-panel px-2 text-xs text-ink focus-visible:outline-2 focus-visible:outline-accent"
            onChange={(event) => onChange({ fontSize: Number(event.target.value) })}
            value={object.fontSize}
          >
            {[12, 14, 15, 16, 20, 24, 32, 40].map((size) => (
              <option key={size} value={size}>{size}px</option>
            ))}
          </select>
          <div aria-label="Text alignment" className="flex items-center rounded-lg border border-line p-0.5" role="group">
            {(['left', 'center', 'right'] as const).map((align) => (
              <button
                aria-label={`Align ${align}`}
                aria-pressed={object.textAlign === align}
                className={`rounded-md px-2 py-1 text-[11px] capitalize transition-colors ${object.textAlign === align ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-hover hover:text-ink'}`}
                key={align}
                onClick={() => onChange({ textAlign: align })}
                type="button"
              >
                {align}
              </button>
            ))}
          </div>
        </>
      )}
      {object.type === 'connector' && (
        <>
          <span aria-hidden="true" className="h-6 w-px bg-line" />
          <button
            aria-label={object.arrowHead === 'end' ? 'Remove arrowhead' : 'Add arrowhead'}
            aria-pressed={object.arrowHead === 'end'}
            className="rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-ink"
            onClick={() => onChange({ arrowHead: object.arrowHead === 'end' ? 'none' : 'end' })}
            type="button"
          >
            {object.arrowHead === 'end' ? 'Arrow on' : 'Add arrow'}
          </button>
        </>
      )}
    </section>
  )
}
