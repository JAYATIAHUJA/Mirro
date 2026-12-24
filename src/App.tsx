import { useReducer, useState } from 'react'
import { Icon } from './components/Icon'
import { BoardCanvas } from './features/board/BoardCanvas'
import { boardReducer, createInitialBoard, NOTE_HEIGHT, NOTE_WIDTH } from './features/board/model'
import type { BoardAction, StickyNote } from './features/board/model'
import { clearSavedBoard, loadBoard, saveBoard } from './features/board/boardStorage'
import type { Viewport } from './features/board/coordinates'
import { BoardToolbar, type Tool } from './features/board/BoardToolbar'
import { ZoomControls } from './features/board/ZoomControls'

export default function App() {
  const [initialLoad] = useState(loadBoard)
  const [board, dispatch] = useReducer(boardReducer, initialLoad.board)
  const [activeTool, setActiveTool] = useState<Tool>('select')
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null)
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const [needsRecovery, setNeedsRecovery] = useState(initialLoad.error !== null)
  const [storageError, setStorageError] = useState<string | null>(initialLoad.error)
  const [hasSaved, setHasSaved] = useState(initialLoad.hasStoredBoard && initialLoad.error === null)

  const updateBoard = (action: BoardAction) => {
    const nextBoard = boardReducer(board, action)
    dispatch(action)
    if (!needsRecovery) {
      const error = saveBoard(nextBoard)
      setStorageError(error)
      if (!error) setHasSaved(true)
    }
  }

  const createNote = (point: { x: number; y: number }) => {
    const note: StickyNote = {
      id: crypto.randomUUID(),
      x: point.x,
      y: point.y,
      width: NOTE_WIDTH,
      height: NOTE_HEIGHT,
      text: '',
      color: 'butter',
    }
    updateBoard({ type: 'note/added', note })
    setSelectedNoteId(note.id)
  }

  const replaceUnreadableBoard = () => {
    const error = clearSavedBoard()
    if (error) {
      setStorageError(error)
      return
    }

    const freshBoard = createInitialBoard()
    dispatch({ type: 'board/reset' })
    setSelectedNoteId(null)
    setViewport({ x: 0, y: 0, scale: 1 })
    setNeedsRecovery(false)
    const saveError = saveBoard(freshBoard)
    setStorageError(saveError)
    setHasSaved(saveError === null)
  }

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-canvas text-ink">
      <BoardCanvas
        activeTool={activeTool}
        board={board}
        onCreateNote={createNote}
        onMoveNote={(id, point) => updateBoard({ type: 'note/moved', id, ...point })}
        onSelectNote={setSelectedNoteId}
        onTextChange={(id, text) => updateBoard({ type: 'note/textChanged', id, text })}
        onViewportChange={setViewport}
        selectedNoteId={selectedNoteId}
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
              if (!board.title.trim()) {
                updateBoard({ type: 'board/titleChanged', title: 'Untitled board' })
              }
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
