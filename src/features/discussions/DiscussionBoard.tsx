import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BoardCanvas } from '../board/BoardCanvas'
import { BoardToolbar, type Tool } from '../board/BoardToolbar'
import { ZoomControls } from '../board/ZoomControls'
import { BoardVersions } from './BoardVersions'
import { BoardSharing } from './BoardSharing'
import { AiFacilitator } from './AiFacilitator'
import { fitBounds, screenToWorld, type Viewport } from '../board/coordinates'
import { getObjectBounds } from '../board/geometry'
import { buildCanvasScene } from '../board/canvasScene'
import { makeBox } from './sharedDocument'
import { makeTemplate } from './boardTemplates'
import { exportBoard } from '../board/boardExport'
import { cloneClipboard, createClipboard, type BoardClipboard } from '../board/boardOperations'
import { VoiceSticky } from './VoiceSticky'
import { api, older, type Board, type Detail, type Inbox, type Member, type Notice, type Thread, type Threads, type User } from './api'
import { useDiscussionEvents } from './useDiscussionEvents'
import { useSharedCanvas } from './useSharedCanvas'

const noop = () => {}
const blankInbox: Inbox = { notifications: [], unread_count: 0, next_before: null }
const emptyThreads: Threads = { threads: [], next_before: null }
const buttons = 'editor-secondary discussion-button'
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const merge = <T,>(first: T[], second: T[], key: (item: T) => string) =>
  [...first, ...second.filter(item => !first.some(existing => key(existing) === key(item)))]
const noticeKey = (item: Notice) => `${item.board_id}/${item.message_id}`

export function DiscussionBoard({ boardId, user }: { boardId: string; user: User }) {
  const [board, setBoard] = useState<Board>()
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    if (uuid.test(boardId)) void api<{ board: Board }>(`/boards/${boardId}`, 'GET', undefined, abort.signal)
      .then(result => setBoard(result.board)).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [boardId])
  if (!board) return <main className="shared-home"><Link to="/shared">← Shared boards</Link>
    <p role={error || !uuid.test(boardId) ? 'alert' : 'status'}>{error || (uuid.test(boardId) ? 'Opening board…' : 'This board is not available.')}</p>
  </main>
  return <WorkspaceBoard initialBoard={board} user={user} />
}

function WorkspaceBoard({ initialBoard, user }: { initialBoard: Board; user: User }) {
  const base = `/boards/${initialBoard.id}`
  const [board, setBoard] = useState(initialBoard)
  const [params, setParams] = useSearchParams()
  const threadId = params.get('thread')
  const noticeId = params.get('notice')
  const [listing, setListing] = useState(emptyThreads)
  const [detail, setDetail] = useState<Detail>()
  const [inbox, setInbox] = useState(blankInbox)
  const [members, setMembers] = useState<Member[]>([])
  const [selection, setSelection] = useState<string[]>([])
  const [tool, setTool] = useState<Tool>('select')
  const [viewport, setViewport] = useState<Viewport>({ x: 80, y: 70, scale: 1 })
  const [tab, setTab] = useState<'discussion' | 'inbox' | 'sharing' | 'ai' | 'history' | 'tools'>('discussion')
  const [revision, invalidate] = useState(0)
  const [inboxRevision, invalidateInbox] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const lastPointer = useRef(0)
  const cancel = useRef(noop)
  const clipboard = useRef<BoardClipboard | null>(null)
  const focusedThread = useRef<string | null>(null)
  const selectedThread = detail?.thread.id === threadId ? detail : undefined
  const mayUseAi = board.role === 'owner' || board.role === 'editor'
  const collaboration = useSharedCanvas(board.id, user.id, mayUseAi, !blocked)
  const { objects, synced, pending, ready, edit } = collaboration
  const canEdit = ready && mayUseAi
  const selectedThreadId = selectedThread?.thread.id
  const scene = useMemo(() => ({ title: board.title, objects }), [board.title, objects])
  const objectIndex = useMemo(() => new Map(objects.map(object => [object.id, object])), [objects])
  const memberLabels = useMemo(() => new Map(members.map(member => [member.id, member.label])), [members])
  const mayWrite = board.role !== 'viewer'
  const fit = (ids?: string[]) => {
    if (!canvas.current) return
    const index = buildCanvasScene(objects)
    const shapes = ids ? ids.flatMap(id => objectIndex.get(id) ?? []) : objects
    if (!shapes.length) return
    const bounds = shapes.map(object => index.lines.get(object.id)?.bounds ?? getObjectBounds(object, objects))
    const x = Math.min(...bounds.map(item => item.x)), y = Math.min(...bounds.map(item => item.y))
    const w = Math.max(...bounds.map(item => item.x + item.w)) - x, h = Math.max(...bounds.map(item => item.y + item.h)) - y
    setViewport(fitBounds({ x, y, w, h }, canvas.current.clientWidth, canvas.current.clientHeight))
  }
  const center = () => ({ x: (canvas.current?.clientWidth ?? 0) / 2, y: (canvas.current?.clientHeight ?? 0) / 2 })
  const select = (ids: string[]) => {
    setSelection(ids)
    if (threadId || noticeId) setParams({})
  }

  function keyDown(event: React.KeyboardEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable], button, a')) return
    const key = event.key.toLowerCase()
    if (key === 'escape') { cancel.current(); setTool('select'); select([]); return }
    const modifier = event.ctrlKey || event.metaKey
    if (modifier && key === 'a') { event.preventDefault(); select(objects.map(object => object.id)); return }
    if (modifier && key === 'c') { event.preventDefault(); copy(); return }
    if (!canEdit) return
    if (modifier && (key === 'z' || key === 'y')) {
      event.preventDefault()
      if (key === 'y' || event.shiftKey) collaboration.redo()
      else collaboration.undo()
    } else if (modifier && key === 'x') {
      event.preventDefault()
      if (copy()) { edit({ type: 'objects/deleted', ids: clipboard.current!.objects.map(object => object.id) }); select([]) }
    } else if (modifier && key === 'v') {
      event.preventDefault()
      paste(clipboard.current)
    } else if (modifier && key === 'd') {
      event.preventDefault()
      paste(createClipboard(scene, selection))
    } else if ((key === 'backspace' || key === 'delete') && selection.length) {
      event.preventDefault()
      edit({ type: 'objects/deleted', ids: selection })
      select([])
    }
  }
  function copy() {
    const copied = createClipboard(scene, selection)
    if (copied) clipboard.current = copied
    return !!copied
  }
  function paste(source: BoardClipboard | null) {
    if (!source) return
    const pasted = cloneClipboard(scene, source, 24 * (source.pasteCount + 1))
    if (!pasted.length) return
    if (source === clipboard.current) clipboard.current = { ...source, pasteCount: source.pasteCount + 1 }
    edit({ type: 'objects/added', objects: pasted })
    select(pasted.map(object => object.id))
  }
  const focusSource = (id: string) => {
    const object = objectIndex.get(id)
    if (!object || !canvas.current) return false
    setViewport(fitBounds(getObjectBounds(object, objects), canvas.current.clientWidth, canvas.current.clientHeight))
    setSelection([id])
    return true
  }
  const openThread = (id: string, notice?: string) => {
    focusedThread.current = null
    setTab('discussion')
    setParams({ thread: id, ...(notice ? { notice } : {}) })
  }
  const refresh = () => invalidate(value => value + 1)
  const refreshInbox = () => invalidateInbox(value => value + 1)
  useDiscussionEvents(changedBoard => {
    if (!changedBoard || changedBoard === board.id) refresh()
    refreshInbox()
  }, !blocked)

  useEffect(() => {
    if (blocked) return
    const abort = new AbortController()
    const signal = abort.signal
    void api<{ board: Board }>(base, 'GET', undefined, signal).then(async result => {
      if (signal.aborted) return
      setBoard(result.board)
      const [data, roster] = await Promise.all([
        api<Threads>(`${base}/threads`, 'GET', undefined, signal),
        result.board.role === 'viewer' ? { members: [] } : api<{ members: Member[] }>(`${base}/members`, 'GET', undefined, signal),
      ])
      if (!signal.aborted) { setListing(data); setMembers(roster.members) }
    }).catch(reason => {
      if (!signal.aborted) {
        if ([401, 404].includes(reason.status)) setBlocked(true)
        setError(reason.message)
      }
    })
    return () => abort.abort()
  }, [base, revision, blocked])

  useEffect(() => {
    if (!threadId || blocked) return
    const abort = new AbortController()
    void api<Detail>(`${base}/threads/${encodeURIComponent(threadId)}`, 'GET', undefined, abort.signal)
      .then(data => { if (!abort.signal.aborted) setDetail(data) })
      .catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [base, threadId, revision, blocked])

  useEffect(() => {
    const abort = new AbortController()
    void api<Inbox>('/notifications', 'GET', undefined, abort.signal)
      .then(data => { if (!abort.signal.aborted) setInbox(data) })
      .catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [inboxRevision])

  useEffect(() => {
    if (!selectedThreadId || !noticeId) return
    const abort = new AbortController()
    void api(`/notifications/${board.id}/${encodeURIComponent(noticeId)}/read`, 'PUT', undefined, abort.signal)
      .then(() => { if (!abort.signal.aborted) {
        invalidateInbox(value => value + 1)
        setParams({ thread: selectedThreadId }, { replace: true })
      } })
      .catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [board.id, noticeId, selectedThreadId, setParams])

  useEffect(() => {
    if (!selectedThread || !synced || !canvas.current || focusedThread.current === selectedThread.thread.id) return
    const object = objectIndex.get(selectedThread.thread.object_id)
    if (!object) return
    focusedThread.current = selectedThread.thread.id
    setViewport(fitBounds(getObjectBounds(object, objects), canvas.current.clientWidth, canvas.current.clientHeight))
    setSelection([object.id])
  }, [objectIndex, objects, selectedThread, synced])

  async function action(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await work() } catch (reason) { setError((reason as Error).message); throw reason } finally { setBusy(false) }
  }
  function run(work: () => Promise<void>) { void action(work).catch(noop) }
  async function send(payload: { id: string; body: string; mention_ids: string[] }) {
    await action(async () => {
      if (selectedThread) await api(`${base}/threads/${selectedThread.thread.id}/replies`, 'POST', payload)
      else {
        const result = await api<{ id: string }>(`${base}/threads`, 'POST', { ...payload, object_id: selection[0] })
        openThread(result.id)
      }
      refresh()
    })
  }

  const pinGroups = new Map<string, Thread[]>()
  for (const item of listing.threads) {
    if (item.resolved_at || !objectIndex.has(item.object_id)) continue
    const group = pinGroups.get(item.object_id) ?? []
    group.push(item)
    pinGroups.set(item.object_id, group)
  }
  const selectedObject = selection.length === 1 ? objectIndex.get(selection[0]) : undefined
  const canResolve = board.role === 'owner' || board.role === 'editor' ||
    (board.role === 'commenter' && selectedThread?.thread.author_id === user.id)
  const label = (id: string) => memberLabels.get(id) ?? (id === user.id ? 'You' : 'Board member')

  if (blocked) return <main className="shared-home"><Link to="/shared">← Shared boards</Link><p role="alert">{error}</p></main>
  return <main className="discussion-workspace" onKeyDown={keyDown}>
    <header className="discussion-header">
      <Link to="/shared">← Shared boards</Link>
      <h1>{board.title}</h1>
      <span className="discussion-sync" role="status">{synced ? pending ? 'Syncing edits…' : 'Canvas synced'
        : ready ? 'Offline · edits queue on this device' : 'Connecting canvas…'} · {board.role}</span>
      {!!collaboration.cursors.length && <span className="discussion-sync" aria-label="Collaborators online"
        title={collaboration.cursors.map(cursor => cursor.label).join(', ')}>{collaboration.cursors.length + 1} online</span>}
      <button type="button" className={buttons} onClick={() => setTab(tab === 'inbox' ? 'discussion' : 'inbox')}>
        Inbox{inbox.unread_count > 0 ? ` (${inbox.unread_count})` : ''}
      </button>
      {board.role === 'owner' && <button type="button" className={buttons}
        onClick={() => setTab(tab === 'sharing' ? 'discussion' : 'sharing')}>Share</button>}
      {mayUseAi && <button type="button" className={buttons} aria-pressed={tab === 'ai'}
        onClick={() => setTab(tab === 'ai' ? 'discussion' : 'ai')}>AI facilitator</button>}
      <button type="button" className={buttons} aria-pressed={tab === 'history'}
        onClick={() => setTab(tab === 'history' ? 'discussion' : 'history')}>History</button>
      <button type="button" className={buttons} aria-pressed={tab === 'tools'}
        onClick={() => setTab(tab === 'tools' ? 'discussion' : 'tools')}>Board tools</button>
    </header>
    <div className="discussion-layout">
      <div className="discussion-canvas" ref={canvas} tabIndex={0} aria-label="Shared canvas"
        onPointerMove={event => {
          const now = performance.now()
          if (now - lastPointer.current < 85) return
          lastPointer.current = now
          const rect = event.currentTarget.getBoundingClientRect()
          collaboration.point(screenToWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top }, viewport))
        }} onPointerLeave={() => collaboration.point(null)}>
        <BoardCanvas board={scene} interactive readOnly={!canEdit}
          activeTool={canEdit || tool === 'hand' ? tool : 'select'} selectedIds={selection} viewport={viewport}
          onSelect={select} onViewportChange={setViewport}
          onCreateObject={(shape, point) => {
            const object = makeBox(shape, point)
            if (!object) return ''
            edit({ type: 'object/added', object })
            setTool('select')
            return object.id
          }} onCreateConnector={(start, end, arrow) => {
            const id = crypto.randomUUID()
            edit({ type: 'object/added', object: { id, type: 'connector', text: '', start, end,
              stroke: '#5953c8', strokeWidth: 2, arrowHead: arrow ? 'end' : 'none' } })
            setTool('select')
            return id
          }} onMoveObjects={(ids, dx, dy) => edit({ type: 'objects/moved', ids, dx, dy })}
          onResizeObject={(id, bounds) => edit({ type: 'object/geometryChanged', id, ...bounds })}
          onConnectorEndpointChange={(id, endpointName, endpoint) => edit({ type: 'connector/endpointChanged', id, endpointName, endpoint })}
          onTextChange={(id, text) => edit({ type: 'object/textChanged', id, text })}
          onTextEditEnd={collaboration.closeGroup} onBusyChange={noop} onRegisterCancel={fn => { cancel.current = fn }} />
        {canEdit && <BoardToolbar activeTool={tool} onChange={setTool} />}
        <div className="discussion-tools">
          {canEdit ? <>
            <button type="button" className={buttons} disabled={!collaboration.history.undo} onClick={collaboration.undo}>Undo</button>
            <button type="button" className={buttons} disabled={!collaboration.history.redo} onClick={collaboration.redo}>Redo</button>
            <button type="button" className={buttons} disabled={!selection.some(id => objectIndex.has(id))} onClick={() => {
              edit({ type: 'objects/deleted', ids: selection }); select([])
            }}>Delete</button>
            <button type="button" className={buttons} disabled={!selection.some(id => objectIndex.has(id))}
              title="Ctrl/⌘ D" onClick={() => paste(createClipboard(scene, selection))}>Duplicate</button>
          </> : <>
            <button type="button" className={buttons} aria-pressed={tool === 'select'} onClick={() => setTool('select')}>Select</button>
            <button type="button" className={buttons} aria-pressed={tool === 'hand'} onClick={() => setTool('hand')}>Pan</button>
          </>}
        </div>
        <ZoomControls viewport={viewport} onChange={setViewport} getCenter={center}
          hasObjects={objects.length > 0} hasSelection={selection.length > 0} onFitAll={() => fit()} onFitSelection={() => fit(selection)} />
        {collaboration.cursors.map(cursor => cursor.point && <div className="discussion-cursor" key={cursor.id}
          style={{ left: cursor.point.x * viewport.scale + viewport.x, top: cursor.point.y * viewport.scale + viewport.y }}>
          <svg aria-hidden="true" viewBox="0 0 16 20" width="16" height="20"><path d="M1 1v16l4-4 4 6 3-2-4-6h6Z" fill="currentColor" stroke="white" /></svg>
          <span>{cursor.label}</span>
        </div>)}
        {synced && [...pinGroups.entries()].flatMap(([id, group]) => {
          const bounds = getObjectBounds(objectIndex.get(id)!, objects)
          const x = (bounds.x + bounds.w) * viewport.scale + viewport.x
          const y = bounds.y * viewport.scale + viewport.y
          return group.map((item, index) => <button key={item.id} type="button" className="discussion-pin"
            style={{ left: x, top: y + index * 32 }}
            aria-label={`Open discussion ${index + 1} on ${objectIndex.get(id)?.text || 'object'}`}
            onClick={() => openThread(item.id)}>{index + 1}</button>)
        })}
      </div>
      <aside className="discussion-panel" aria-label={tab === 'ai' ? 'AI facilitator' : tab === 'inbox' ? 'Notification inbox' : tab === 'sharing' ? 'Board sharing' : tab === 'history' ? 'Board history' : tab === 'tools' ? 'Board tools' : 'Board discussions'}>
        {error && <p role="alert" className="discussion-error">{error} <button type="button" onClick={() => setError('')}>Dismiss</button></p>}
        {tab === 'ai' && mayUseAi ? <>
          <AiFacilitator boardId={board.id} selection={selection} ready={synced && !pending} onFocus={focusSource}
            stickySelection={selection.every(id => objectIndex.get(id)?.type === 'sticky' && objectIndex.get(id)?.text.trim())} />
          {selectedObject && <form className="discussion-composer" key={`${selectedObject.id}:${selectedObject.text}`}
            onSubmit={event => {
              event.preventDefault()
              const label = String(new FormData(event.currentTarget).get('label') ?? '').trim()
              if (synced) { edit({ type: 'object/textChanged', id: selectedObject.id, text: label }); collaboration.closeGroup() }
            }}>
            <label>{selectedObject.type === 'frame' ? 'Frame label' : selectedObject.type === 'connector' ? 'Relationship label' : 'Object label'}
              <input name="label" defaultValue={selectedObject.text} maxLength={20000} /></label>
            <button type="submit" disabled={!synced} className={buttons}>Save label</button>
          </form>}
        </>
          : tab === 'history' ? <BoardVersions boardId={board.id} canSave={mayUseAi} canRestore={board.role === 'owner'} ready={synced && !pending} />
          : tab === 'tools' ? <>
            <h2>Export board</h2>
            <div className="discussion-tags">{(['png', 'svg', 'pdf'] as const).map(format => (
              <button key={format} className={buttons} type="button" disabled={!ready || busy}
                onClick={() => run(() => exportBoard(objects, board.title, format))}>{format.toUpperCase()}</button>
            ))}</div>
            {mayUseAi && <><h2 className="discussion-tool-heading">Templates</h2>
              <div className="discussion-tags">{([['retro', 'Retrospective'], ['journey', 'User journey']] as const).map(([kind, title]) => (
                <button key={kind} className={buttons} type="button" disabled={!canEdit} onClick={() => {
                  const inserted = makeTemplate(kind, screenToWorld(center(), viewport))
                  edit({ type: 'objects/added', objects: inserted })
                  select(inserted.map(object => object.id))
                }}>{title}</button>
            ))}</div>
              <VoiceSticky boardId={board.id} ready={canEdit && synced} onInsert={text => {
                const object = makeBox('sticky', screenToWorld(center(), viewport), text)!
                edit({ type: 'object/added', object }); select([object.id])
              }} />
            </>}
          </>
          : tab === 'sharing' && board.role === 'owner' ? <BoardSharing boardId={board.id} /> : tab === 'inbox' ? <>
          <h2>Inbox</h2>
          {!inbox.notifications.length && <p>No notifications yet.</p>}
          {inbox.notifications.map(notice => <Link className="discussion-item" key={noticeKey(notice)}
            to={`/shared/${notice.board_id}?thread=${notice.thread_id}&notice=${notice.message_id}`}
            onClick={() => { focusedThread.current = null; setTab('discussion') }}>
            <strong>{notice.kind === 'mention' ? 'You were mentioned' : 'New reply'}</strong>
            <small>{notice.read_at ? 'Read' : 'Unread'}</small>
          </Link>)}
          {inbox.next_before && <button type="button" className={buttons} disabled={busy} onClick={() => run(async () => {
            const data = await api<Inbox>(`/notifications${older(inbox.next_before)}`)
            setInbox(current => ({ ...data, notifications: merge(current.notifications, data.notifications, noticeKey) }))
          })}>Older notifications</button>}
        </> : selectedThread ? <>
          <div className="discussion-title"><h2>Thread</h2><button type="button" className={buttons} onClick={() => setParams({})}>All threads</button></div>
          <p className="discussion-context">{synced ? (objectIndex.has(selectedThread.thread.object_id) ? 'Object discussion' : 'Object deleted')
            : 'Checking attachment…'}{selectedThread.thread.resolved_at ? ' · Resolved' : ''}</p>
          {canResolve && <button type="button" className={buttons} disabled={busy} onClick={() => run(async () => {
            await api(`${base}/threads/${threadId}`, 'PATCH', { resolved: !selectedThread.thread.resolved_at })
            refresh()
          })}>{selectedThread.thread.resolved_at ? 'Reopen thread' : 'Resolve thread'}</button>}
          {selectedThread.next_before && <button type="button" className={buttons} disabled={busy} onClick={() => run(async () => {
            const data = await api<Detail>(`${base}/threads/${threadId}${older(selectedThread.next_before)}`)
            setDetail(current => current?.thread.id === data.thread.id ?
              { ...current, next_before: data.next_before, messages: merge(data.messages, current.messages, message => message.id) } : current)
          })}>Older replies</button>}
          <ol className="discussion-messages">{selectedThread.messages.map(message => <li key={message.id}>
            <strong>{label(message.author_id)}</strong><p>{message.body}</p>
            {!!message.mention_ids.length && <div className="discussion-tags">{message.mention_ids.map(id => <span key={id}>@{label(id)}</span>)}</div>}
          </li>)}</ol>
          {mayWrite && !selectedThread.thread.resolved_at && <Composer key={threadId} members={members} send={send} busy={busy} reply />}
        </> : <>
          <h2>Discussions</h2>
          {threadId && <p role="status">Opening thread…</p>}
          {!threadId && mayWrite && (selectedObject && synced
            ? <Composer key={selectedObject.id} members={members} send={send} busy={busy || pending} />
            : <p>Select an object to start a discussion.</p>)}
          {!listing.threads.length && <p>No discussions yet.</p>}
          {listing.threads.map(item => <button type="button" className="discussion-item" key={item.id} onClick={() => openThread(item.id)}>
            <strong>{objectIndex.get(item.object_id)?.text || (!synced ? 'Object discussion' : objectIndex.has(item.object_id) ? 'Untitled object' : 'Object deleted')}</strong>
            <small>{item.resolved_at ? 'Resolved' : 'Open'}</small>
          </button>)}
          {listing.next_before && <button type="button" className={buttons} disabled={busy} onClick={() => run(async () => {
            const data = await api<Threads>(`${base}/threads${older(listing.next_before)}`)
            setListing(current => ({ ...data, threads: merge(current.threads, data.threads, item => item.id) }))
          })}>Older threads</button>}
        </>}
      </aside>
    </div>
  </main>
}

function Composer({ members, send, busy, reply = false }: {
  members: Member[]; send: (input: { id: string; body: string; mention_ids: string[] }) => Promise<void>; busy: boolean; reply?: boolean
}) {
  const [text, setText] = useState('')
  const [mentions, setMentions] = useState<string[]>([])
  const id = useRef<string | null>(null)
  const changed = () => { id.current = null }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!text.trim() || busy) return
    try {
      id.current ??= crypto.randomUUID()
      await send({ id: id.current, body: text, mention_ids: mentions })
      changed()
      setText('')
      setMentions([])
    } catch { /* Retain the draft and its retry ID. */ }
  }
  return <form className="discussion-composer" onSubmit={event => void submit(event)}>
    <label>{reply ? 'Write a reply' : 'Start a discussion'}
      <textarea rows={3} maxLength={2000} required value={text} disabled={busy}
        onChange={event => { changed(); setText(event.target.value) }} />
    </label>
    {!!members.length && <label>Mention a member
      <select value="" disabled={busy || mentions.length >= 20} onChange={event => {
        if (event.target.value) { changed(); setMentions([...mentions, event.target.value]) }
      }}>
        <option value="">@ Add mention</option>
        {members.filter(member => !mentions.includes(member.id)).map(member =>
          <option key={member.id} value={member.id}>{member.label} · {member.role}{members.filter(item => item.label === member.label && item.role === member.role).length > 1 ? ` · ${member.id.slice(0, 8)}` : ''}</option>)}
      </select>
    </label>}
    {!!mentions.length && <div className="discussion-tags">{mentions.map(member => <button key={member} disabled={busy}
      type="button" onClick={() => { changed(); setMentions(mentions.filter(id => id !== member)) }}>
      @{members.find(item => item.id === member)?.label ?? 'Board member'} ×</button>)}</div>}
    <button type="submit" className="editor-primary discussion-button" disabled={busy || !text.trim()}>
      {reply ? 'Post reply' : 'Post comment'}
    </button>
  </form>
}
