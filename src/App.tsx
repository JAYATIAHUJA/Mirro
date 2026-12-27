import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { IconButton, Separator } from './components/EditorControls'
import { Icon } from './components/Icon'
import { BoardCanvas } from './features/board/BoardCanvas'
import { BoardToolbar, type Tool } from './features/board/BoardToolbar'
import {
  getMovementIds,
  isBoxObject,
  type BoardAction,
  type BoardState,
  type CanvasObject,
  type ConnectorEndpoint,
  type ObjectStylePatch,
  type ShapeKind,
} from './features/board/model'
import { clickBounds, makeBox } from './features/board/shapes'
import { arrangeMoves, connectedCopy, type ArrangeCommand, type Side } from './features/board/layoutTools'
import {
  getConnectorPoints,
  getObjectBounds,
  type Bounds,
} from './features/board/geometry'
import { boardHistoryReducer, createBoardHistory } from './features/board/boardHistory'
import { cloneClipboard, createClipboard, type BoardClipboard } from './features/board/boardOperations'
import { useBoardSave } from './features/workspace/useBoardSave'
import type { BoardDocument } from './features/workspace/workspaceStorage'
import { fitBounds, nextZoomStep, screenToWorld, zoomAtPoint, type Viewport } from './features/board/coordinates'
import { fontShortcut, stepFontSize, TOOL_KEYS, viewShortcut, type ViewCommand } from './features/board/viewShortcuts'
import { SelectionToolbar } from './features/board/SelectionToolbar'
import { ZoomControls } from './features/board/ZoomControls'
import { createSampleBoard } from './features/board/sampleBoard'

export default function App({ document }: { document: BoardDocument }) {
  const [history, dispatch] = useReducer(
    boardHistoryReducer,
    document.board,
    createBoardHistory,
  )
  const board = history.present
  const { blocker, error: storageError, flush, status: saveStatus } = useBoardSave(document, board)
  const [activeTool, setActiveTool] = useState<Tool>('select')
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rectangle')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [canvasBusy, setCanvasBusy] = useState(false)
  const helpButtonRef = useRef<HTMLButtonElement>(null)
  const clipboardRef = useRef<BoardClipboard | null>(null)
  const spacePanTool = useRef<Tool | null>(null)
  const cancelCanvasGesture = useRef<() => void>(() => {})
  const activeToolRef = useRef(activeTool)
  const registerCanvasCancel = useCallback((cancel: () => void) => {
    cancelCanvasGesture.current = cancel
  }, [])
  const shortcutsRef = useRef<{
    board: BoardState
    undo: () => void
    redo: () => void
    copy: () => void
    cut: () => void
    paste: () => void
    duplicate: () => void
    delete: () => void
    view: (command: ViewCommand) => void
    font: (direction: 1 | -1) => void
    layer: (direction: 'forward' | 'backward') => void
    nudge: (dx: number, dy: number) => void
  } | null>(null)
  const selectedObject = selectedIds.length === 1
    ? board.objects.find((object) => object.id === selectedIds[0])
    : undefined

  const selectionBounds = selectedIds.length > 0 && activeTool === 'select' && !canvasBusy
    ? combinedBounds(selectedObject ? [selectedObject] : board.objects.filter((object) => selectedIds.includes(object.id)), board.objects)
    : null

  const updateBoards = (actions: BoardAction[], group?: string) => {
    if (actions.length === 0) return
    dispatch({ type: 'board/edited', actions, group })
  }

  const updateBoard = (action: BoardAction, group?: string) => updateBoards([action], group)
  const closeHistoryGroup = () => dispatch({ type: 'history/closeGroup' })

  const createObject = (tool: Tool, bounds: Bounds): string => {
    const { x, y, w, h } = bounds
    const object = makeBox(tool, { x, y }, undefined, { w, h, ...(tool === 'rectangle' ? { shape: shapeKind } : {}) })
    if (!object) throw new Error(`Tool ${tool} does not create a box object.`)
    updateBoard({ type: 'object/added', object })
    setActiveTool('select')
    return object.id
  }

  const quickConnect = (sourceId: string, side: Side): string | undefined => {
    const source = board.objects.find((object) => object.id === sourceId)
    if (!source || !isBoxObject(source)) return undefined
    const added = connectedCopy(source, side, board.objects)
    updateBoard({ type: 'objects/added', objects: added })
    return added[0].id
  }

  const arrangeSelection = (command: ArrangeCommand) => {
    const objects = board.objects.filter((object) => selectedIds.includes(object.id))
    updateBoards(arrangeMoves(objects, command).map((move) => ({ type: 'objects/moved' as const, ids: [move.id], dx: move.dx, dy: move.dy })))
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
        routing: 'elbow',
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

  const resizeObject = (id: string, bounds: Bounds, fontSize?: number) => {
    updateBoards([
      { type: 'object/geometryChanged', id, ...bounds },
      ...(fontSize ? [{ type: 'object/styleChanged' as const, id, style: { fontSize } }] : []),
    ])
  }

  const loadExampleBoard = () => {
    if (board.objects.length > 0) return
    const example = createSampleBoard(() => crypto.randomUUID(), board.title)
    dispatch({
      type: 'board/edited',
      actions: [{ type: 'objects/added', objects: example.objects }],
    })
    setSelectedIds([])
    const bounds = combinedBounds(example.objects, example.objects)
    if (bounds) setViewport(fitBounds(bounds, window.innerWidth, window.innerHeight))
  }

  const addFirstNote = () => {
    const point = screenToWorld(
      { x: window.innerWidth / 2, y: window.innerHeight / 2 },
      viewport,
    )
    const id = createObject('sticky', clickBounds('sticky', point))
    setSelectedIds([id])
  }

  const applyStyle = (style: ObjectStylePatch, continuous?: boolean) => {
    updateBoards(
      selectedIds.map((id) => ({ type: 'object/styleChanged' as const, id, style })),
      continuous ? `style:${selectedIds.join(',')}:${Object.keys(style).join(',')}` : undefined,
    )
  }

  const deleteSelection = useCallback(() => {
    if (selectedIds.length === 0) return
    dispatch({
      type: 'board/edited',
      actions: [{ type: 'objects/deleted', ids: selectedIds }],
    })
    setSelectedIds([])
  }, [selectedIds])

  const copySelection = useCallback(() => {
    const clipboard = createClipboard(board, selectedIds)
    if (clipboard) clipboardRef.current = clipboard
  }, [board, selectedIds])

  const cutSelection = useCallback(() => {
    const clipboard = createClipboard(board, selectedIds)
    if (!clipboard) return
    clipboardRef.current = clipboard
    dispatch({
      type: 'board/edited',
      actions: [{ type: 'objects/deleted', ids: clipboard.objects.map((object) => object.id) }],
    })
    setSelectedIds([])
  }, [board, selectedIds])

  const pasteSelection = useCallback(() => {
    const clipboard = clipboardRef.current
    if (!clipboard) return
    const offset = 24 * (clipboard.pasteCount + 1)
    const pasted = cloneClipboard(board, clipboard, offset)
    if (pasted.length === 0) return
    clipboardRef.current = { ...clipboard, pasteCount: clipboard.pasteCount + 1 }
    dispatch({ type: 'board/edited', actions: [{ type: 'objects/added', objects: pasted }] })
    setSelectedIds(pasted.map((object) => object.id))
  }, [board])

  const duplicateSelection = useCallback(() => {
    const clipboard = createClipboard(board, selectedIds)
    if (!clipboard) return
    const copies = cloneClipboard(board, clipboard, 24)
    dispatch({ type: 'board/edited', actions: [{ type: 'objects/added', objects: copies }] })
    setSelectedIds(copies.map((object) => object.id))
  }, [board, selectedIds])

  const changeSelectionLayer = (direction: 'forward' | 'backward') => {
    if (selectedIds.length > 0) {
      updateBoard({ type: 'objects/layerChanged', ids: selectedIds, direction })
    }
  }

  const fitObjects = (objects: CanvasObject[]) => {
    const bounds = combinedBounds(objects, board.objects)
    if (bounds) setViewport(fitBounds(bounds, window.innerWidth, window.innerHeight))
  }

  const fitAllObjects = () => fitObjects(board.objects)
  const fitSelectedObjects = () => {
    const ids = new Set(selectedIds)
    fitObjects(board.objects.filter((object) => ids.has(object.id)))
  }

  const undo = useCallback(() => {
    const previous = history.past[history.past.length - 1]
    if (!previous) return
    const remaining = new Set(previous.objects.map((object) => object.id))
    setSelectedIds((ids) => ids.filter((id) => remaining.has(id)))
    dispatch({ type: 'history/undo' })
  }, [history])
  const redo = useCallback(() => {
    const next = history.future[0]
    if (!next) return
    const available = new Set(next.objects.map((object) => object.id))
    setSelectedIds((ids) => ids.filter((id) => available.has(id)))
    dispatch({ type: 'history/redo' })
  }, [history])

  useEffect(() => {
    activeToolRef.current = activeTool
    shortcutsRef.current = {
      board,
      undo,
      redo,
      copy: copySelection,
      cut: cutSelection,
      paste: pasteSelection,
      duplicate: duplicateSelection,
      delete: deleteSelection,
      view(command) {
        const center = { x: window.innerWidth / 2, y: window.innerHeight / 2 }
        if (command === 'fit-all') fitAllObjects()
        else if (command === 'fit-selection') fitSelectedObjects()
        else setViewport(zoomAtPoint(viewport, center, command === 'zoom-reset' ? 1
          : nextZoomStep(viewport.scale, command === 'zoom-in' ? 1 : -1)))
      },
      font(direction) {
        const first = board.objects.find((object) => selectedIds.includes(object.id) && object.type !== 'connector')
        if (first && first.type !== 'connector') applyStyle({ fontSize: stepFontSize(first.fontSize, direction) })
      },
      layer: changeSelectionLayer,
      nudge(dx, dy) {
        if (selectedIds.length) moveObjects(selectedIds, dx, dy)
      },
    }
  })

  useEffect(() => {
    const isEditable = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"]') !== null)

    const setToolFromShortcut = (tool: Tool) => {
      if (spacePanTool.current !== null) spacePanTool.current = tool
      setActiveTool(tool)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const current = shortcutsRef.current
      if (!current || isEditable(event.target)) return
      if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        if (spacePanTool.current === null) {
          spacePanTool.current = activeToolRef.current
          setActiveTool('hand')
        }
        return
      }

      const key = event.key.toLowerCase()
      const modifier = event.metaKey || event.ctrlKey
      const view = viewShortcut(event)
      if (view) {
        event.preventDefault()
        current.view(view)
        return
      }
      const font = fontShortcut(event)
      if (font) {
        event.preventDefault()
        current.font(font)
        return
      }
      const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }
      const arrow = arrows[key]
      if (arrow && !modifier && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        current.nudge(arrow[0] * (event.shiftKey ? 10 : 1), arrow[1] * (event.shiftKey ? 10 : 1))
        return
      }
      if (modifier) {
        if (event.key === ']' || event.key === '[') {
          event.preventDefault()
          current.layer(event.key === ']' ? 'forward' : 'backward')
          return
        }
        if (key === 'z') {
          event.preventDefault()
          if (event.shiftKey) current.redo()
          else current.undo()
        } else if (key === 'y') {
          event.preventDefault()
          current.redo()
        } else if (key === 'a') {
          event.preventDefault()
          setSelectedIds(current.board.objects.map((object) => object.id))
        } else if (key === 'c') {
          event.preventDefault()
          current.copy()
        } else if (key === 'x') {
          event.preventDefault()
          current.cut()
        } else if (key === 'v') {
          event.preventDefault()
          current.paste()
        } else if (key === 'd') {
          event.preventDefault()
          current.duplicate()
        }
        return
      }

      if (key === 'escape') {
        event.preventDefault()
        setShortcutsOpen(false)
        closeHistoryGroup()
        cancelCanvasGesture.current()
        setSelectedIds([])
        setToolFromShortcut('select')
      } else if (key === 'delete' || key === 'backspace') {
        event.preventDefault()
        current.delete()
      } else if (TOOL_KEYS[key] && !event.altKey) setToolFromShortcut(TOOL_KEYS[key])
      else if (key === '?' || (event.code === 'Slash' && event.shiftKey)) {
        event.preventDefault()
        setShortcutsOpen((open) => !open)
      }
    }

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key !== ' ' || spacePanTool.current === null) return
      setActiveTool(spacePanTool.current)
      spacePanTool.current = null
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
    }
  }, [])

  const setTitle = (title: string) => {
    updateBoard({ type: 'board/titleChanged', title }, 'board-title')
  }
  const saveMessage =
    saveStatus === 'saving' ? 'Saving' : saveStatus === 'error' ? 'Not saved locally' : 'Saved on this device'

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-canvas text-ink">
      <BoardCanvas
        activeTool={activeTool}
        board={board}
        interactive
        onBusyChange={setCanvasBusy}
        onConnectorEndpointChange={(id, endpointName, endpoint) =>
          updateBoard({ type: 'connector/endpointChanged', id, endpointName, endpoint })
        }
        onCreateConnector={createConnector}
        onCreateObject={createObject}
        onQuickConnect={quickConnect}
        shapeKind={shapeKind}
        onMoveObjects={moveObjects}
        onResizeObject={resizeObject}
        onSelect={setSelectedIds}
        onTextChange={(id, text) => updateBoard({ type: 'object/textChanged', id, text }, `text:${id}`)}
        onTextEditEnd={closeHistoryGroup}
        onRegisterCancel={registerCanvasCancel}
        onViewportChange={setViewport}
        selectedIds={selectedIds}
        viewport={viewport}
      />

      <header className="editor-header">
        <div className="editor-board-identity">
          <Link aria-label="Back to workspace" className="editor-control editor-workspace-link" title="Back to workspace" to="/"><Icon name="back" /></Link>
          <img alt="Mirro" className="editor-mark editor-board-mark" height={26} src="/favicon.svg" width={26} />
          <Separator />
          <label className="sr-only" htmlFor="board-title">Board title</label>
          <input
            autoComplete="off"
            className="editor-title"
            id="board-title"
            maxLength={80}
            onBlur={() => {
              closeHistoryGroup()
              if (!board.title.trim()) setTitle('Untitled board')
            }}
            onChange={(event) => setTitle(event.target.value)}
            value={board.title}
          />
        </div>
        <div className="editor-header-actions">
          <div className="editor-save" data-status={saveStatus} role="status" aria-live="polite" title={saveMessage}>
            <Icon name={saveStatus === 'error' ? 'warning' : saveStatus === 'saved' ? 'check' : 'device'} />
            <span>{saveMessage}</span>
          </div>
          <Separator />
          <IconButton disabled={history.past.length === 0} icon="undo" label="Undo" onClick={undo} shortcut="Ctrl/⌘ Z" tipSide="below" />
          <IconButton disabled={history.future.length === 0} icon="redo" label="Redo" onClick={redo} shortcut="Ctrl/⌘ Shift Z" tipSide="below" />
          <IconButton aria-controls={shortcutsOpen ? 'keyboard-shortcuts-panel' : undefined} aria-expanded={shortcutsOpen}
            icon="help" label="Keyboard shortcuts" onClick={() => setShortcutsOpen((open) => !open)} ref={helpButtonRef} shortcut="?" tipSide="below" />
        </div>
      </header>

      {shortcutsOpen && <KeyboardShortcutsPanel onClose={() => {
        setShortcutsOpen(false)
        helpButtonRef.current?.focus()
      }} />}
      {saveStatus === 'error' && (
        <div
          className="absolute right-4 top-16 z-30 flex max-w-[min(26rem,calc(100vw-2rem))] items-start gap-3 rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-xs text-rose-900 shadow-toolbar"
          role="alert"
        >
          <div className="min-w-0">
            <p className="font-semibold">Changes could not be saved</p>
            <p className="mt-1 break-words text-rose-800">{storageError ?? 'Changes are not saved on this device.'}</p>
          </div>
          <button
            className="shrink-0 rounded-lg bg-rose-50 px-2.5 py-1.5 font-semibold text-rose-900 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
            onClick={() => { void flush() }}
            type="button"
          >
            Retry
          </button>
        </div>
      )}

      {board.objects.length === 0 && (
        <section aria-label="Getting started" className="editor-empty">
          <svg aria-hidden="true" className="editor-empty-art" fill="none" viewBox="0 0 104 72">
            <path d="M13 25v-8h8m62 0h8v8m0 22v8h-8m-62 0h-8v-8" stroke="currentColor" strokeWidth="1.5" />
            <rect x="32" y="26" width="42" height="31" rx="3" fill="var(--color-panel)" stroke="currentColor" transform="rotate(8 32 26)" />
            <rect x="25" y="16" width="42" height="34" rx="3" fill="var(--color-iris-wash)" stroke="var(--color-accent)" transform="rotate(-8 25 16)" />
            <path d="m34 27 22-3m-21 10 15-2" stroke="var(--color-accent)" strokeLinecap="round" strokeWidth="1.5" />
          </svg>
          <h1>Start with an idea</h1>
          <p>Put a thought on the board and build from there.</p>
          <div className="editor-empty-actions">
            <button className="editor-primary" onClick={addFirstNote} type="button">
              <Icon name="sticky" /> Add a sticky note
            </button>
            <button className="editor-secondary" onClick={loadExampleBoard} type="button">
              <Icon name="example" /> Load example board
            </button>
          </div>
        </section>
      )}

      <BoardToolbar activeTool={activeTool} onChange={setActiveTool} onShapeKindChange={setShapeKind} shapeKind={shapeKind} />
      {selectionBounds && (
        <SelectionToolbar
          bounds={selectionBounds}
          objects={board.objects.filter((object) => selectedIds.includes(object.id))}
          onChange={applyStyle}
          onCloseGroup={closeHistoryGroup}
          onCopy={copySelection}
          onDelete={deleteSelection}
          onDuplicate={duplicateSelection}
          onLayerChange={changeSelectionLayer}
          onArrange={arrangeSelection}
          onResize={selectedObject ? (bounds) => updateBoard({ type: 'object/geometryChanged', id: selectedObject.id, ...bounds }) : undefined}
          viewport={viewport}
        />
      )}
      <ZoomControls
        hasObjects={board.objects.length > 0}
        hasSelection={selectedIds.length > 0}
        onChange={setViewport}
        onFitAll={fitAllObjects}
        onFitSelection={fitSelectedObjects}
        viewport={viewport}
      />

      {blocker.state === 'blocked' && (
        <div className="editor-leave-notice editor-surface" role="status">
          {saveStatus === 'error' ? (
            <>
              <p>Mirro couldn’t save this board. Retry above, stay here, or leave without saving.</p>
              <button className="editor-secondary workspace-button" onClick={blocker.reset} type="button">Stay on board</button>
              <button className="editor-secondary workspace-button" onClick={blocker.proceed} type="button">Leave without saving</button>
            </>
          ) : <p>Saving before leaving…</p>}
        </div>
      )}
    </main>
  )
}

function KeyboardShortcutsPanel({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLElement>(null)
  useEffect(() => { panelRef.current?.focus({ preventScroll: true }) }, [])
  const shortcuts = [
    ['Select and move', 'V'],
    ['Pan canvas', 'H or Space'],
    ['Sticky note', 'N'],
    ['Shape (pick one from the toolbar)', 'R'],
    ['Draw at any size', 'Drag; Shift keeps equal sides, Alt draws from the center'],
    ['Ellipse', 'O'],
    ['Text', 'T'],
    ['Connector / arrow / frame', 'L / A / F'],
    ['Edit selected text', 'Enter'],
    ['Add a connected shape', 'Click a + handle; drag it to draw an arrow'],
    ['Move without snapping', 'Hold Ctrl/Cmd while dragging'],
    ['Zoom in / out / 100%', 'Ctrl/Cmd + / − / 0'],
    ['Fit all / selection', 'Shift + 1 / Shift + 2'],
    ['Pan with trackpad', 'Two-finger scroll; pinch zooms'],
    ['Text size', 'Ctrl/Cmd + Shift + < / >'],
    ['Nudge selection', 'Arrow keys (Shift for 10 px)'],
    ['Copy / cut / paste', 'Ctrl/Cmd + C / X / V'],
    ['Duplicate', 'Ctrl/Cmd + D'],
    ['Undo / redo', 'Ctrl/Cmd + Z; redo: Ctrl/Cmd + Shift + Z or Y'],
    ['Select all', 'Ctrl/Cmd + A'],
    ['Delete selection', 'Delete or Backspace'],
    ['Cancel / deselect', 'Escape'],
  ]

  return (
    <section
      aria-label="Keyboard shortcuts"
      className="editor-surface editor-help"
      id="keyboard-shortcuts-panel"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
      ref={panelRef}
      role="dialog"
      tabIndex={-1}
    >
      <div className="editor-help-heading">
        <h2>Keyboard shortcuts</h2>
        <IconButton icon="close" label="Close keyboard shortcuts" onClick={onClose} tipSide="below" />
      </div>
      <dl>
        {shortcuts.map(([action, keys]) => (
          <div key={action}>
            <dt>{action}</dt>
            <dd><kbd>{keys}</kbd></dd>
          </div>
        ))}
      </dl>
      <p>Shortcuts pause while you type in a text field.</p>
    </section>
  )
}

function combinedBounds(objects: CanvasObject[], allObjects: CanvasObject[]): Bounds | null {
  if (objects.length === 0) return null
  const bounds = objects.map((object) => getObjectBounds(object, allObjects))
  const left = Math.min(...bounds.map((bound) => bound.x))
  const top = Math.min(...bounds.map((bound) => bound.y))
  const right = Math.max(...bounds.map((bound) => bound.x + bound.w))
  const bottom = Math.max(...bounds.map((bound) => bound.y + bound.h))
  return { x: left, y: top, w: right - left, h: bottom - top }
}
