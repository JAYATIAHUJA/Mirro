import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Icon } from './components/Icon'
import { BoardCanvas } from './features/board/BoardCanvas'
import { BoardToolbar, type Tool } from './features/board/BoardToolbar'
import {
  COLOR_SWATCHES,
  createInitialBoard,
  getMovementIds,
  TEXT_COLORS,
  type BoardAction,
  type BoardState,
  type CanvasObject,
  type ConnectorEndpoint,
  type ObjectStylePatch,
} from './features/board/model'
import {
  getConnectorPoints,
  getObjectBounds,
  type Bounds,
  type WorldPoint,
} from './features/board/geometry'
import { boardHistoryReducer, createBoardHistory } from './features/board/boardHistory'
import { cloneClipboard, createClipboard, type BoardClipboard } from './features/board/boardOperations'
import { clearSavedBoard, loadBoard, saveBoard } from './features/board/boardStorage'
import { fitBounds, screenToWorld, type Viewport } from './features/board/coordinates'
import { ZoomControls } from './features/board/ZoomControls'
import { createSampleBoard } from './features/board/sampleBoard'

export default function App() {
  const [history, dispatch] = useReducer(
    boardHistoryReducer,
    createInitialBoard(),
    createBoardHistory,
  )
  const board = history.present
  const [activeTool, setActiveTool] = useState<Tool>('select')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const [needsRecovery, setNeedsRecovery] = useState(false)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<'loading' | 'local' | 'saving' | 'saved' | 'error'>('loading')
  const [isLoaded, setIsLoaded] = useState(false)
  const [isDirty, setIsDirty] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const clipboardRef = useRef<BoardClipboard | null>(null)
  const saveRevision = useRef(0)
  const spacePanTool = useRef<Tool | null>(null)
  const cancelCanvasGesture = useRef<() => void>(() => {})
  const activeToolRef = useRef(activeTool)
  const registerCanvasCancel = useCallback((cancel: () => void) => {
    cancelCanvasGesture.current = cancel
  }, [])
  const shortcutsRef = useRef<{
    board: BoardState
    isLoaded: boolean
    undo: () => void
    redo: () => void
    copy: () => void
    cut: () => void
    paste: () => void
    duplicate: () => void
    delete: () => void
  } | null>(null)
  const selectedObject = selectedIds.length === 1
    ? board.objects.find((object) => object.id === selectedIds[0])
    : undefined

  useEffect(() => {
    let active = true
    loadBoard().then((result) => {
      if (!active) return
      dispatch({ type: 'history/loaded', board: result.board })
      setNeedsRecovery(result.error !== null)
      setStorageError(result.error ?? result.storageError)
      setSaveStatus(result.error || result.storageError ? 'error' : result.hasStoredBoard ? 'saved' : 'local')
      setIsLoaded(true)
    }).catch((error: unknown) => {
      if (!active) return
      setStorageError(`Saved board could not be loaded: ${error instanceof Error ? error.message : 'Unknown browser storage error.'}`)
      setSaveStatus('error')
      setIsLoaded(true)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!isLoaded || !isDirty || needsRecovery) return
    const revision = ++saveRevision.current
    const timeout = window.setTimeout(() => {
      saveBoard(board).then(() => {
        if (revision !== saveRevision.current) return
        setStorageError(null)
        setSaveStatus('saved')
        setIsDirty(false)
      }).catch((error: unknown) => {
        if (revision !== saveRevision.current) return
        setStorageError(error instanceof Error ? error.message : 'Changes are not saved on this device.')
        setSaveStatus('error')
      })
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [board, isDirty, isLoaded, needsRecovery])

  const updateBoards = (actions: BoardAction[], group?: string) => {
    if (actions.length === 0) return
    dispatch({ type: 'board/edited', actions, group })
    setIsDirty(true)
    setSaveStatus('saving')
  }

  const updateBoard = (action: BoardAction, group?: string) => updateBoards([action], group)
  const closeHistoryGroup = () => dispatch({ type: 'history/closeGroup' })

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
    setIsDirty(true)
    setSaveStatus('saving')
  }

  const addFirstNote = () => {
    const point = screenToWorld(
      { x: window.innerWidth / 2, y: window.innerHeight / 2 },
      viewport,
    )
    const id = createObject('sticky', point)
    setSelectedIds([id])
  }

  const retrySave = async () => {
    const revision = ++saveRevision.current
    setSaveStatus('saving')
    try {
      await saveBoard(board)
      if (revision !== saveRevision.current) return
      setStorageError(null)
      setSaveStatus('saved')
      setIsDirty(false)
    } catch (error) {
      if (revision !== saveRevision.current) return
      setStorageError(error instanceof Error ? error.message : 'Changes are not saved on this device.')
      setSaveStatus('error')
    }
  }

  const replaceUnreadableBoard = async () => {
    try {
      await clearSavedBoard()
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Saved board data could not be replaced.')
      return
    }

    const freshBoard = createInitialBoard()
    dispatch({ type: 'history/loaded', board: freshBoard })
    setSelectedIds([])
    setViewport({ x: 0, y: 0, scale: 1 })
    setNeedsRecovery(false)
    setStorageError(null)
    setIsDirty(true)
    setSaveStatus('saving')
  }

  const applyStyle = (style: ObjectStylePatch) => {
    if (selectedObject) updateBoard(
      { type: 'object/styleChanged', id: selectedObject.id, style },
      style.strokeWidth === undefined ? undefined : `style:${selectedObject.id}:strokeWidth`,
    )
  }

  const deleteSelection = useCallback(() => {
    if (selectedIds.length === 0) return
    dispatch({
      type: 'board/edited',
      actions: [{ type: 'objects/deleted', ids: selectedIds }],
    })
    setIsDirty(true)
    setSaveStatus('saving')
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
    setIsDirty(true)
    setSaveStatus('saving')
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
    setIsDirty(true)
    setSaveStatus('saving')
    setSelectedIds(pasted.map((object) => object.id))
  }, [board])

  const duplicateSelection = useCallback(() => {
    const clipboard = createClipboard(board, selectedIds)
    if (!clipboard) return
    const copies = cloneClipboard(board, clipboard, 24)
    dispatch({ type: 'board/edited', actions: [{ type: 'objects/added', objects: copies }] })
    setIsDirty(true)
    setSaveStatus('saving')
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
    setIsDirty(true)
    setSaveStatus('saving')
    dispatch({ type: 'history/undo' })
  }, [history])
  const redo = useCallback(() => {
    const next = history.future[0]
    if (!next) return
    const available = new Set(next.objects.map((object) => object.id))
    setSelectedIds((ids) => ids.filter((id) => available.has(id)))
    setIsDirty(true)
    setSaveStatus('saving')
    dispatch({ type: 'history/redo' })
  }, [history])

  useEffect(() => {
    activeToolRef.current = activeTool
    shortcutsRef.current = {
      board,
      isLoaded,
      undo,
      redo,
      copy: copySelection,
      cut: cutSelection,
      paste: pasteSelection,
      duplicate: duplicateSelection,
      delete: deleteSelection,
    }
  }, [activeTool, board, isLoaded, undo, redo, copySelection, cutSelection, pasteSelection, duplicateSelection, deleteSelection])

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
      if (!current?.isLoaded || isEditable(event.target)) return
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
      if (modifier) {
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
      } else if (key === 'v') setToolFromShortcut('select')
      else if (key === 'h') setToolFromShortcut('hand')
      else if (key === 'n') setToolFromShortcut('sticky')
      else if (key === 'r') setToolFromShortcut('rectangle')
      else if (key === 'o') setToolFromShortcut('ellipse')
      else if (key === 't') setToolFromShortcut('text')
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
    saveStatus === 'loading' ? 'Loading board'
      : saveStatus === 'saving' ? 'Saving'
        : saveStatus === 'saved' ? 'Saved on this device'
          : saveStatus === 'error' ? 'Not saved locally'
            : 'Local board'

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-canvas text-ink">
      <BoardCanvas
        activeTool={activeTool}
        board={board}
        interactive={isLoaded}
        onConnectorEndpointChange={(id, endpointName, endpoint) =>
          updateBoard({ type: 'connector/endpointChanged', id, endpointName, endpoint })
        }
        onCreateConnector={createConnector}
        onCreateObject={createObject}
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

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between p-4 sm:p-5">
        <div className="pointer-events-auto flex h-12 items-center gap-3 rounded-2xl border border-line bg-panel px-3 shadow-toolbar max-sm:gap-2 max-sm:px-2 mobile-header">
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
            className="w-28 border-0 bg-transparent text-sm font-semibold tracking-[-0.01em] text-ink outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-accent/40 sm:w-48 mobile-title"
            id="board-title"
            maxLength={80}
            onBlur={() => {
              closeHistoryGroup()
              if (!board.title.trim()) setTitle('Untitled board')
            }}
            onChange={(event) => setTitle(event.target.value)}
            value={board.title}
          />
          <span aria-hidden="true" className="h-5 w-px bg-line" />
          <button
            aria-label="Undo"
            className="control-button mobile-hide-control"
            disabled={history.past.length === 0}
            onClick={undo}
            title="Undo"
            type="button"
          >
            <Icon name="undo" className="h-4 w-4" />
          </button>
          <button
            aria-label="Redo"
            className="control-button mobile-hide-control"
            disabled={history.future.length === 0}
            onClick={redo}
            title="Redo"
            type="button"
          >
            <Icon name="redo" className="h-4 w-4" />
          </button>
          <button
            aria-controls="keyboard-shortcuts-panel"
            aria-expanded={shortcutsOpen}
            aria-label="Keyboard shortcuts"
            className={`control-button ${shortcutsOpen ? 'tool-button-active' : ''}`}
            onClick={() => setShortcutsOpen((open) => !open)}
            title="Keyboard shortcuts (?)"
            type="button"
          >
            <Icon name="help" className="h-4 w-4" />
          </button>
        </div>

        <div aria-label={saveMessage} aria-live="polite" className="pointer-events-auto mt-1 flex min-h-9 items-center gap-1.5 rounded-xl border border-line/80 bg-panel/90 px-2.5 text-[11px] font-medium text-muted shadow-sm backdrop-blur mobile-save-status" role="status">
          <Icon
            className={`h-3.5 w-3.5 mobile-save-icon ${saveStatus === 'error' ? 'text-amber-700' : saveStatus === 'saved' ? 'text-emerald-700' : 'text-muted'}`}
            name={saveStatus === 'error' ? 'warning' : saveStatus === 'saved' ? 'check' : 'sticky'}
          />
          <span className="sr-only sm:not-sr-only">
            {saveMessage}
          </span>
        </div>
      </header>

      {shortcutsOpen && <KeyboardShortcutsPanel onClose={() => setShortcutsOpen(false)} />}
      {saveStatus === 'error' && !needsRecovery && (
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
            onClick={retrySave}
            type="button"
          >
            Retry
          </button>
        </div>
      )}

      {isLoaded && !needsRecovery && board.objects.length === 0 && (
        <section
          aria-label="Getting started"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-4"
        >
          <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-line bg-panel/95 p-5 text-center shadow-toolbar backdrop-blur">
            <p className="text-sm font-semibold text-ink">A clear space for your next idea</p>
            <p className="mt-1.5 text-xs leading-5 text-muted">
              Add a note to begin, or explore a small example with notes, shapes, connections, and frames.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={addFirstNote}
                type="button"
              >
                Add a sticky note
              </button>
              <button
                className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={loadExampleBoard}
                type="button"
              >
                Load example board
              </button>
            </div>
            <p className="mt-3 text-[11px] text-muted">
              Select <kbd>V</kbd> · Pan <kbd>H</kbd> or <kbd>Space</kbd> · Note <kbd>N</kbd> · Shortcuts <kbd>?</kbd>
            </p>
          </div>
        </section>
      )}

      <BoardToolbar activeTool={activeTool} onChange={setActiveTool} />
      {selectedObject && (
        <ObjectStyleToolbar
          object={selectedObject}
          onChange={applyStyle}
          onCloseGroup={closeHistoryGroup}
          onCopy={copySelection}
          onDelete={deleteSelection}
          onDuplicate={duplicateSelection}
          onLayerChange={changeSelectionLayer}
        />
      )}
      {selectedIds.length > 1 && (
        <SelectionActions
          onCopy={copySelection}
          onDelete={deleteSelection}
          onDuplicate={duplicateSelection}
          onLayerChange={changeSelectionLayer}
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

function KeyboardShortcutsPanel({ onClose }: { onClose: () => void }) {
  const shortcuts = [
    ['Select and move', 'V'],
    ['Pan canvas', 'H or Space'],
    ['Sticky note', 'N'],
    ['Rectangle', 'R'],
    ['Ellipse', 'O'],
    ['Text', 'T'],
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
      aria-modal="false"
      className="absolute left-4 top-16 z-30 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-4 shadow-toolbar sm:left-auto sm:right-5"
      id="keyboard-shortcuts-panel"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
      role="dialog"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink">Keyboard shortcuts</h2>
        <button
          aria-label="Close keyboard shortcuts"
          className="rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={onClose}
          type="button"
        >
          Close
        </button>
      </div>
      <dl className="mt-3 space-y-2">
        {shortcuts.map(([action, keys]) => (
          <div className="flex items-center justify-between gap-3 text-xs" key={action}>
            <dt className="text-muted">{action}</dt>
            <dd className="text-right font-medium text-ink">{keys}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t border-line pt-3 text-[11px] leading-4 text-muted">
        Shortcuts pause while you type in a text field.
      </p>
    </section>
  )
}

interface ObjectStyleToolbarProps {
  object: CanvasObject
  onChange: (style: ObjectStylePatch) => void
  onCloseGroup: () => void
  onCopy: () => void
  onDuplicate: () => void
  onDelete: () => void
  onLayerChange: (direction: 'forward' | 'backward') => void
}

function ObjectStyleToolbar({
  object,
  onChange,
  onCloseGroup,
  onCopy,
  onDuplicate,
  onDelete,
  onLayerChange,
}: ObjectStyleToolbarProps) {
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
      className="absolute left-1/2 top-[5.25rem] z-20 flex max-w-[calc(100vw-10rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-xl border border-line bg-panel/95 px-2.5 py-2 shadow-toolbar backdrop-blur max-sm:top-16 max-sm:max-w-[calc(100vw-1rem)] max-sm:gap-1.5 max-sm:px-2"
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
            onKeyUp={onCloseGroup}
            onPointerUp={onCloseGroup}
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
      <span aria-hidden="true" className="h-6 w-px bg-line" />
      <ObjectActions
        onCopy={onCopy}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
        onLayerChange={onLayerChange}
      />
    </section>
  )
}

interface ObjectActionsProps {
  onCopy: () => void
  onDuplicate: () => void
  onDelete: () => void
  onLayerChange: (direction: 'forward' | 'backward') => void
}

function ObjectActions({
  onCopy,
  onDuplicate,
  onDelete,
  onLayerChange,
}: ObjectActionsProps) {
  return (
    <div aria-label="Object actions" className="flex items-center gap-0.5" role="group">
      <button aria-label="Copy" className="control-button" onClick={onCopy} title="Copy" type="button">
        <Icon name="copy" className="h-4 w-4" />
      </button>
      <button aria-label="Duplicate" className="control-button" onClick={onDuplicate} title="Duplicate" type="button">
        <Icon name="duplicate" className="h-4 w-4" />
      </button>
      <button aria-label="Bring forward" className="control-button" onClick={() => onLayerChange('forward')} title="Bring forward" type="button">
        <Icon name="forward" className="h-4 w-4" />
      </button>
      <button aria-label="Send backward" className="control-button" onClick={() => onLayerChange('backward')} title="Send backward" type="button">
        <Icon name="backward" className="h-4 w-4" />
      </button>
      <button aria-label="Delete" className="control-button text-rose-700 hover:bg-rose-50" onClick={onDelete} title="Delete" type="button">
        <Icon name="delete" className="h-4 w-4" />
      </button>
    </div>
  )
}

type SelectionActionsProps = ObjectActionsProps

function SelectionActions(props: SelectionActionsProps) {
  return (
    <section
      aria-label="Selection actions"
      className="absolute left-1/2 top-[5.25rem] z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-line bg-panel/95 px-2 py-1.5 shadow-toolbar backdrop-blur max-sm:top-16 max-sm:max-w-[calc(100vw-1rem)] max-sm:gap-0.5 max-sm:px-1"
    >
      <span className="px-2 text-xs font-medium text-muted">Multiple selected</span>
      <span aria-hidden="true" className="h-6 w-px bg-line" />
      <ObjectActions {...props} />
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
