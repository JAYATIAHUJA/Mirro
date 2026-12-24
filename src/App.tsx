import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { IconButton, Separator } from './components/EditorControls'
import { Icon } from './components/Icon'
import { BoardCanvas } from './features/board/BoardCanvas'
import { BoardToolbar, type Tool } from './features/board/BoardToolbar'
import {
  createInitialBoard,
  getMovementIds,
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
import { SelectionToolbar } from './features/board/SelectionToolbar'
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
  const [canvasBusy, setCanvasBusy] = useState(false)
  const helpButtonRef = useRef<HTMLButtonElement>(null)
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

  const selectionBounds = selectedIds.length > 0 && activeTool === 'select' && !canvasBusy
    ? combinedBounds(selectedObject ? [selectedObject] : board.objects.filter((object) => selectedIds.includes(object.id)), board.objects)
    : null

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
        onBusyChange={setCanvasBusy}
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

      <header className="editor-header">
        <div className="editor-board-identity">
          <img alt="Mirro" className="editor-mark" height={26} src="/favicon.svg" width={26} />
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
          <a className="editor-secondary px-2 py-1 text-xs" href="/shared">Shared boards</a>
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

      <BoardToolbar activeTool={activeTool} onChange={setActiveTool} />
      {selectionBounds && (
        <SelectionToolbar
          bounds={selectionBounds}
          count={selectedIds.length}
          object={selectedObject}
          onChange={applyStyle}
          onCloseGroup={closeHistoryGroup}
          onCopy={copySelection}
          onDelete={deleteSelection}
          onDuplicate={duplicateSelection}
          onLayerChange={changeSelectionLayer}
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
  const panelRef = useRef<HTMLElement>(null)
  useEffect(() => { panelRef.current?.focus({ preventScroll: true }) }, [])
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
