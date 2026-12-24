import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link, useLoaderData, useNavigate, useRevalidator, useSearchParams } from 'react-router-dom'
import { EditorPopover, IconButton, PopoverAction } from '../../components/EditorControls'
import { Icon } from '../../components/Icon'
import {
  createWorkspaceBoard, deleteWorkspaceBoard, duplicateWorkspaceBoard, renameWorkspaceBoard,
  type BoardMetadata, type WorkspaceMigration,
} from './workspaceStorage'

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
type Sort = 'updated' | 'created' | 'name'
type DialogState = { type: 'rename' | 'delete'; board: BoardMetadata }

export default function WorkspaceDashboard() {
  const { boards, migration } = useLoaderData() as { boards: BoardMetadata[]; migration: WorkspaceMigration }
  const [params, setParams] = useSearchParams()
  const recent = params.get('section') === 'recent'
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('updated')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [busy, setBusy] = useState(false)
  const actionLock = useRef(false)
  const focusFallback = useRef<HTMLButtonElement>(null)
  const revalidator = useRevalidator()
  const navigate = useNavigate()

  const filtered = boards.filter((board) => (!recent || board.lastOpenedAt !== null)
    && board.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const recency = (board: BoardMetadata) => recent ? board.lastOpenedAt ?? 0 : board.updatedAt
  filtered.sort((a, b) => {
    const comparison = sort === 'name' ? a.title.localeCompare(b.title, undefined, { numeric: true })
      : sort === 'created' ? b.createdAt - a.createdAt : recency(b) - recency(a)
    return comparison || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
  })
  const imported = boards.find((board) => board.id === migration.importedBoardId)

  const run = async (action: () => Promise<void>, onError: (message: string | null) => void = setFailure) => {
    if (actionLock.current) return
    actionLock.current = true
    setBusy(true)
    onError(null)
    try { await action() } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'The workspace change could not be saved.')
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }
  const create = () => void run(async () => {
    const board = await createWorkspaceBoard()
    await navigate(`/boards/${board.id}`)
  })

  const duplicate = (board: BoardMetadata) => void run(async () => {
    const copy = await duplicateWorkspaceBoard(board.id)
    await revalidator.revalidate()
    setAnnouncement(`Created ${copy.title}.`)
  })

  return (
    <div className="workspace">
      <aside className="workspace-sidebar" aria-label="Workspace sidebar">
        <Link className="workspace-brand" to="/" aria-label="Mirro workspace">
          <img src="/favicon.svg" alt="" width="30" height="30" />
          <span>Mirro<small>Local workspace</small></span>
        </Link>
        <nav aria-label="Workspace views">
          <span className="workspace-nav-label">Workspace</span>
          <Link aria-current={recent ? undefined : 'page'} to="/"><Icon name="grid" /> All boards</Link>
          <Link aria-current={recent ? 'page' : undefined} to="/?section=recent"><Icon name="clock" /> Recent</Link>
          <Link to="/shared"><Icon name="grid" /> Shared boards</Link>
        </nav>
        <div className="workspace-local"><Icon name="device" /><span>Stored on this device</span></div>
      </aside>
      <main className="workspace-main">
        <div className="workspace-content">
          <header className="workspace-heading">
            <div><p className="workspace-eyebrow">Your workspace</p><h1>{recent ? 'Recent boards' : 'All boards'}</h1></div>
            <button className="editor-primary workspace-button" type="button" onClick={create} disabled={busy} ref={focusFallback}><Icon name="plus" /> New board</button>
          </header>
          {migration.warning && (
            <div className="workspace-notice" role="status"><Icon name="warning" /><div><strong>Previous board needs attention</strong><p>{migration.warning}</p></div><button className="editor-secondary workspace-button" onClick={() => void revalidator.revalidate()} type="button">Check again</button></div>
          )}
          {imported && !params.has('hide-import') && (
            <div className="workspace-notice workspace-import" role="status">
              <Icon name="check" /><div><strong>Previous board imported</strong><p><Link to={`/boards/${imported.id}`}>{imported.title}</Link> is ready in this workspace. The original is unchanged.</p></div>
              <IconButton icon="close" label="Dismiss import notice" onClick={() => setParams((current) => { current.set('hide-import', '1'); return current }, { replace: true })} />
            </div>
          )}
          {failure && <p className="workspace-error" role="alert">{failure}</p>}
          <p className="sr-only" role="status">{announcement}</p>
          {boards.length > 0 && (
            <div className="workspace-toolbar">
              <label className="workspace-search"><Icon name="search" /><input onChange={(event) => setQuery(event.target.value)} value={query} placeholder="Search boards…" aria-label="Search boards" type="search" /></label>
              <div className="workspace-tools">
                <label className="workspace-sort"><span className="sr-only">Sort boards</span><select value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
                  <option value="updated">{recent ? 'Last opened' : 'Last edited'}</option><option value="created">Newest created</option><option value="name">Name A–Z</option>
                </select><Icon name="chevron" /></label>
                <div className="workspace-view-toggle" aria-label="Board layout" role="group">
                  <IconButton icon="grid" label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')} />
                  <IconButton icon="list" label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')} />
                </div>
              </div>
            </div>
          )}
          {filtered.length > 0 ? (
            <>
              <p className="workspace-count" aria-live="polite">{filtered.length} {filtered.length === 1 ? 'board' : 'boards'}</p>
              <ul className={`workspace-boards workspace-${view}`} aria-label={recent ? 'Recent boards' : 'All boards'}>
                {filtered.map((board) => (
                  <li className="workspace-card" key={board.id}>
                    <Link className="workspace-card-link" to={`/boards/${board.id}`}>
                      <BoardPreview board={board} />
                      <div className="workspace-card-info">
                        <h2 title={board.title}>{board.title || 'Untitled board'}</h2>
                        <p>{board.objectCount ? `${board.objectCount} ${board.objectCount === 1 ? 'object' : 'objects'}` : 'Empty board'}<span aria-hidden="true"> · </span>{recent ? 'Opened ' : 'Edited '}<time dateTime={new Date(recency(board)).toISOString()}>{timeFormat.format(recency(board))}</time></p>
                      </div>
                    </Link>
                    <EditorPopover icon="more" label={`Actions for ${board.title || 'Untitled board'}`} placement="below" tipSide="below">
                      {(close) => <>
                        <PopoverAction disabled={busy} icon="edit" label="Rename" onClick={() => { close(); setDialog({ type: 'rename', board }) }} />
                        <PopoverAction disabled={busy} icon="duplicate" label="Duplicate" onClick={() => { close(); duplicate(board) }} />
                        <PopoverAction disabled={busy} className="editor-danger" icon="delete" label="Delete" onClick={() => { close(); setDialog({ type: 'delete', board }) }} />
                      </>}
                    </EditorPopover>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <section className="workspace-empty">
              <div className="workspace-empty-mark"><Icon name={query.trim() ? 'search' : recent && boards.length > 0 ? 'clock' : 'example'} /></div>
              <h2>{query.trim() ? 'No matching boards' : recent && boards.length > 0 ? 'Nothing opened recently' : 'Make room for your first idea'}</h2>
              <p>{query.trim() ? 'Try another title or clear your search.' : recent && boards.length > 0 ? 'Boards you open will appear here.' : 'Create a board for notes, diagrams, and whatever you’re working through.'}</p>
              {query.trim() ? <button className="editor-secondary workspace-button" type="button" onClick={() => setQuery('')}>Clear search</button>
                : recent && boards.length > 0 ? <Link className="editor-secondary workspace-button" to="/">Browse all boards</Link>
                  : <button className="editor-primary workspace-button" type="button" onClick={create} disabled={busy}><Icon name="plus" /> Create a board</button>}
            </section>
          )}
        </div>
      </main>
      {dialog && <BoardDialog state={dialog} busy={busy} onClose={() => setDialog(null)} onSubmit={(title, onError) => void run(async () => {
        if (dialog.type === 'rename') {
          await renameWorkspaceBoard(dialog.board.id, title)
          setAnnouncement('Board renamed.')
        } else {
          await deleteWorkspaceBoard(dialog.board.id)
          setAnnouncement('Board deleted.')
        }
        setDialog(null)
        await revalidator.revalidate()
        if (dialog.type === 'delete') focusFallback.current?.focus()
      }, onError)} />}
    </div>
  )
}

function BoardPreview({ board }: { board: BoardMetadata }) {
  return (
    <div aria-hidden="true" className="workspace-preview">
      {board.preview.length === 0 ? <Icon name="example" /> : (
        <svg viewBox="0 0 320 156" focusable="false">
          {board.preview.map((shape, index) => {
            if (shape.type === 'line') return <line key={index} x1={shape.x} y1={shape.y} x2={shape.x2} y2={shape.y2} stroke={shape.stroke} strokeWidth="1.25" />
            if (shape.type === 'ellipse') return <ellipse key={index} cx={shape.x + shape.w / 2} cy={shape.y + shape.h / 2} rx={shape.w / 2} ry={shape.h / 2} fill={shape.fill} stroke={shape.stroke} />
            if (shape.type === 'text') return <path key={index} d={`M ${shape.x} ${shape.y + 2} h ${shape.w * 0.7} m ${-shape.w * 0.7} 4 h ${shape.w * 0.47}`} fill="none" stroke={shape.stroke} opacity=".55" />
            return <g key={index}>
              <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.type === 'sticky' ? 2 : 1} fill={shape.fill} stroke={shape.stroke} />
              {shape.type === 'frame' && <path d={`M ${shape.x} ${shape.y + Math.min(7, shape.h / 2)} h ${shape.w}`} stroke={shape.stroke} opacity=".65" />}
              {shape.type === 'sticky' && shape.w > 12 && shape.h > 10 && <path d={`M ${shape.x + 4} ${shape.y + 4} h ${shape.w * 0.55} m ${-shape.w * 0.55} 3 h ${shape.w * 0.38}`} stroke="#40394d" opacity=".35" />}
            </g>
          })}
        </svg>
      )}
    </div>
  )
}

function BoardDialog({ state, busy, onClose, onSubmit }: {
  state: DialogState; busy: boolean; onClose: () => void
  onSubmit: (title: string, onError: (message: string | null) => void) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const label = useId()
  const [title, setTitle] = useState(state.board.title)
  const [error, setError] = useState<string | null>(null)
  const rename = state.type === 'rename'
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    const titleInput = node?.querySelector('input')
    titleInput?.select()
    return () => node?.close()
  }, [])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit(title, setError)
  }
  return (
    <dialog className="workspace-dialog editor-surface" ref={dialog} aria-labelledby={label} onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
      <form onSubmit={submit}>
        <h2 id={label}>{rename ? 'Rename board' : 'Delete board?'}</h2>
        {rename ? <label>Board name<input required onChange={(event) => setTitle(event.target.value)} value={title} maxLength={80} /></label>
          : <p><strong>{state.board.title || 'Untitled board'}</strong> and its contents will be removed from this workspace. This cannot be undone.</p>}
        {error && <p role="alert" className="workspace-error">{error}</p>}
        <div className="workspace-dialog-actions">
          <button className="editor-secondary workspace-button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className={`${rename ? 'editor-primary' : 'workspace-destructive'} workspace-button`} type="submit" disabled={busy || (rename && !title.trim())}>{rename ? 'Save name' : 'Delete board'}</button>
        </div>
      </form>
    </dialog>
  )
}
