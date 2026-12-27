import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { IconButton, Separator } from '../../components/EditorControls'
import { Icon, type IconName } from '../../components/Icon'
import { BoardCanvas } from '../board/BoardCanvas'
import { BoardToolbar, type Tool } from '../board/BoardToolbar'
import { ZoomControls } from '../board/ZoomControls'
import { SelectionToolbar } from '../board/SelectionToolbar'
import { Minimap } from '../board/Minimap'
import { BoardVersions } from './BoardVersions'
import { BoardSharing } from './BoardSharing'
import { AiFacilitator } from './AiFacilitator'
import { fitBounds, nextZoomStep, screenToWorld, zoomAtPoint, type Viewport } from '../board/coordinates'
import { getObjectBounds, type WorldPoint } from '../board/geometry'
import { buildCanvasScene } from '../board/canvasScene'
import { makeBox } from './sharedDocument'
import { TemplateGallery } from './TemplateGallery'
import { TEMPLATES } from './boardTemplates'
import { exportBoard } from '../board/boardExport'
import { createClipboard, type BoardClipboard } from '../board/boardOperations'
import {
  boundsOf, clipboardText, MIRRO_CLIPBOARD_TYPE, objectsFromText, parseClipboard, pasteClipboard, serializeClipboard,
} from '../board/pasteContent'
import { fontShortcut, stepFontSize, TOOL_KEYS, viewShortcut, type ViewCommand } from '../board/viewShortcuts'
import { isBoxObject, type BoardAction, type CanvasObject, type ObjectStylePatch, type ShapeKind } from '../board/model'
import { arrangeMoves, connectedCopy, type ArrangeCommand } from '../board/layoutTools'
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
const editable = (target: EventTarget | null) => target instanceof HTMLElement &&
  (target.isContentEditable || !!target.closest('input, textarea, select, [contenteditable="true"]'))
const avatarColors = ['#5546b8', '#b4503f', '#2f7d4f', '#2f64c2', '#a3561a', '#8a3f8f']
const initials = (label: string) => label.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('') || '?'
type Tab = 'discussion' | 'inbox' | 'sharing' | 'ai' | 'history' | 'tools'
const tabLabels: Record<Tab, string> = {
  discussion: 'Board discussions', inbox: 'Notification inbox', sharing: 'Board sharing', ai: 'AI facilitator',
  history: 'Board history', tools: 'Templates and export',
}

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

function PanelTab({ icon, label, active, badge, onClick }: { icon: IconName; label: string; active: boolean; badge?: number; onClick: () => void }) {
  return <button type="button" className="discussion-tab" aria-pressed={active} onClick={onClick}
    aria-label={badge ? `${label}, ${badge} unread` : label} title={label}>
    <Icon name={icon} /><span className="discussion-tab-label">{label}</span>
    {!!badge && <span aria-hidden="true" className="discussion-badge">{badge > 99 ? '99+' : badge}</span>}
  </button>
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
  const [tab, setTab] = useState<Tab>('discussion')
  const [panelOpen, setPanelOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 900 || !!threadId)
  const [helpOpen, setHelpOpen] = useState(false)
  const [minimapOpen, setMinimapOpen] = useState(true)
  const [canvasBusy, setCanvasBusy] = useState(false)
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const [stickyFill, setStickyFill] = useState<string>()
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rectangle')
  const [toast, setToast] = useState('')
  const [revision, invalidate] = useState(0)
  const [inboxRevision, invalidateInbox] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const lastPointer = useRef(0)
  const pointer = useRef<{ point: WorldPoint; inside: boolean }>({ point: { x: 0, y: 0 }, inside: false })
  const lastPaste = useRef<{ x: number; y: number; count: number } | null>(null)
  const spaceTool = useRef<Tool | null>(null)
  const cancel = useRef(noop)
  const clipboard = useRef<BoardClipboard | null>(null)
  const copiedText = useRef<string | null>(null)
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
  const selectedObjects = useMemo(() => selection.flatMap(id => objectIndex.get(id) ?? []), [selection, objectIndex])

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const observer = new ResizeObserver(() => setCanvasSize({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  const fitTo = (shapes: CanvasObject[], all: CanvasObject[] = objects) => {
    if (!canvas.current || !shapes.length) return
    const index = buildCanvasScene(all)
    const bounds = shapes.map(object => index.lines.get(object.id)?.bounds ?? getObjectBounds(object, all))
    const x = Math.min(...bounds.map(item => item.x)), y = Math.min(...bounds.map(item => item.y))
    const w = Math.max(...bounds.map(item => item.x + item.w)) - x, h = Math.max(...bounds.map(item => item.y + item.h)) - y
    setViewport(fitBounds({ x, y, w, h }, canvas.current.clientWidth, canvas.current.clientHeight))
  }
  const fit = (ids?: string[]) => fitTo(ids ? ids.flatMap(id => objectIndex.get(id) ?? []) : objects)
  const center = () => ({ x: (canvas.current?.clientWidth ?? 0) / 2, y: (canvas.current?.clientHeight ?? 0) / 2 })
  const select = (ids: string[]) => {
    setSelection(ids)
    if (threadId || noticeId) setParams({})
  }
  const openPanel = (next: Tab) => {
    if (panelOpen && tab === next) setPanelOpen(false)
    else { setTab(next); setPanelOpen(true) }
  }
  const runView = (command: ViewCommand) => {
    if (command === 'fit-all') fit()
    else if (command === 'fit-selection') { if (selection.length) fit(selection) }
    else setViewport(zoomAtPoint(viewport, center(), command === 'zoom-reset' ? 1
      : nextZoomStep(viewport.scale, command === 'zoom-in' ? 1 : -1)))
  }
  // Inserted content is selected and, when it lands off-screen, brought into view.
  const insert = (inserted: CanvasObject[], focus = false) => {
    if (!inserted.length) return
    edit({ type: 'objects/added', objects: inserted })
    select(inserted.map(object => object.id))
    const bounds = focus ? boundsOf(inserted, inserted) : null
    if (bounds && canvas.current) {
      const view = screenToWorld({ x: 0, y: 0 }, viewport)
      const visible = bounds.x >= view.x && bounds.y >= view.y
        && bounds.x + bounds.w <= view.x + canvas.current.clientWidth / viewport.scale
        && bounds.y + bounds.h <= view.y + canvas.current.clientHeight / viewport.scale
      if (!visible) setViewport(fitBounds(bounds, canvas.current.clientWidth, canvas.current.clientHeight))
    }
  }
  // New sticky notes reuse the last sticky colour the user picked, as in FigJam.
  const sticky = (point: WorldPoint, text?: string, size?: { w: number; h: number }) => {
    const object = makeBox('sticky', point, text, size)
    return object && stickyFill && object.type === 'sticky' ? { ...object, fill: stickyFill } : object
  }
  const applyStyle = (style: ObjectStylePatch, continuous = false) => {
    if (!selectedObjects.length) return
    edit(selectedObjects.map(object => ({ type: 'object/styleChanged' as const, id: object.id, style })), continuous)
    if (style.fill && selectedObjects.some(object => object.type === 'sticky')) setStickyFill(style.fill)
  }
  const deleteSelection = () => {
    if (!selectedObjects.length) return
    edit({ type: 'objects/deleted', ids: selection })
    select([])
  }
  const arrange = (command: ArrangeCommand) => {
    const moves = arrangeMoves(selectedObjects, command)
    if (moves.length) edit(moves.map(move => ({ type: 'objects/moved' as const, ids: [move.id], dx: move.dx, dy: move.dy })))
  }
  const duplicate = () => {
    const source = createClipboard(scene, selection)
    if (source) insert(pasteClipboard(scene, source))
  }

  function keyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (editable(event.target)) return
    const onControl = !!(event.target as HTMLElement).closest('button, a, [role="dialog"]')
    const key = event.key.toLowerCase()
    const modifier = event.ctrlKey || event.metaKey
    if (key === 'escape') { cancel.current(); setTool('select'); setHelpOpen(false); select([]); return }
    const view = viewShortcut(event)
    if (view) { event.preventDefault(); runView(view); return }
    if (event.key === '?' || (event.code === 'Slash' && event.shiftKey)) { event.preventDefault(); setHelpOpen(open => !open); return }
    if (modifier && key === 'a') { event.preventDefault(); select(objects.map(object => object.id)); return }
    if (!modifier && !event.altKey && !onControl) {
      if (event.key === ' ') {
        event.preventDefault()
        if (spaceTool.current === null && !event.repeat) { spaceTool.current = tool; setTool('hand') }
        return
      }
      if (key === 'm') { setMinimapOpen(open => !open); return }
      const next = TOOL_KEYS[key]
      if (next && (canEdit || next === 'select' || next === 'hand')) { setTool(next); return }
    }
    if (!canEdit) return
    const font = fontShortcut(event)
    if (font) {
      event.preventDefault()
      const current = selectedObjects.find(object => object.type !== 'connector')
      if (current) applyStyle({ fontSize: stepFontSize(current.fontSize, font) })
      return
    }
    const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }
    const arrow = arrows[key]
    if (arrow && !modifier && selectedObjects.length && !onControl) {
      event.preventDefault()
      const step = event.shiftKey ? 10 : 1
      edit({ type: 'objects/moved', ids: selection, dx: arrow[0] * step, dy: arrow[1] * step })
    } else if (modifier && (key === 'z' || key === 'y')) {
      event.preventDefault()
      if (key === 'y' || event.shiftKey) collaboration.redo()
      else collaboration.undo()
    } else if (modifier && key === 'd') {
      event.preventDefault()
      duplicate()
    } else if (modifier && (event.key === ']' || event.key === '[')) {
      event.preventDefault()
      if (selection.length) edit({ type: 'objects/layerChanged', ids: selection, direction: event.key === ']' ? 'forward' : 'backward' })
    } else if ((key === 'backspace' || key === 'delete') && selection.length && !onControl) {
      event.preventDefault()
      deleteSelection()
    }
  }
  function keyUp(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key !== ' ' || spaceTool.current === null) return
    setTool(spaceTool.current)
    spaceTool.current = null
  }

  // Native copy/cut/paste events give access to the system clipboard without a permission prompt.
  const clipboardActions = useRef({ copy: (_event: ClipboardEvent, _cut: boolean) => {}, paste: (_event: ClipboardEvent) => {} })
  useEffect(() => {
    clipboardActions.current = {
      copy(event, cut) {
        if (editable(event.target) || window.getSelection()?.toString()) return
        const copied = createClipboard(scene, selection)
        if (!copied) return
        event.preventDefault()
        clipboard.current = copied
        copiedText.current = clipboardText(copied.objects)
        event.clipboardData?.setData('text/plain', copiedText.current)
        event.clipboardData?.setData(MIRRO_CLIPBOARD_TYPE, serializeClipboard(copied))
        if (cut && canEdit) {
          edit({ type: 'objects/deleted', ids: copied.objects.map(object => object.id) })
          select([])
        }
      },
      paste(event) {
        if (editable(event.target) || !canEdit) return
        event.preventDefault()
        const data = event.clipboardData
        const text = data?.getData('text/plain') ?? ''
        const copied = parseClipboard(data?.getData(MIRRO_CLIPBOARD_TYPE))
        const internal = clipboard.current && (!text || text === copiedText.current) ? clipboard.current : null
        const source = copied ?? internal
        let at = pointer.current.inside ? pointer.current.point : screenToWorld(center(), viewport)
        // Repeated pastes at the same spot cascade instead of stacking exactly on top of each other.
        const repeat = lastPaste.current && Math.hypot(lastPaste.current.x - at.x, lastPaste.current.y - at.y) < 1
        const count = repeat ? lastPaste.current!.count + 1 : 0
        lastPaste.current = { x: at.x, y: at.y, count }
        at = { x: at.x + count * 24, y: at.y + count * 24 }
        if (source) {
          insert(pasteClipboard(scene, source, at), true)
          return
        }
        if (text.trim()) {
          const created = objectsFromText(text, at, (kind, point, value) => makeBox(kind, point, value), stickyFill)
          insert(created, true)
          if (created.length > 1) setToast(`Pasted ${created.length} sticky notes, one per line`)
          return
        }
        if (data?.files.length) setToast('Images and files can’t be pasted yet. Paste text or board objects.')
      },
    }
  })
  useEffect(() => {
    const copy = (event: ClipboardEvent) => clipboardActions.current.copy(event, false)
    const cut = (event: ClipboardEvent) => clipboardActions.current.copy(event, true)
    const paste = (event: ClipboardEvent) => clipboardActions.current.paste(event)
    document.addEventListener('copy', copy)
    document.addEventListener('cut', cut)
    document.addEventListener('paste', paste)
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', cut)
      document.removeEventListener('paste', paste)
    }
  }, [])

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
    setPanelOpen(true)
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
  const selectionBounds = canEdit && tool === 'select' && !canvasBusy && selectedObjects.length
    ? boundsOf(selectedObjects, objects) : null
  const people = [{ id: 'self', label: user.email, self: true }, ...collaboration.cursors.map(cursor => ({ id: String(cursor.id), label: cursor.label, self: false }))]
  const status = synced ? pending ? 'Syncing edits…' : 'Canvas synced' : ready ? 'Offline · edits queue on this device' : 'Connecting canvas…'

  if (blocked) return <main className="shared-home"><Link to="/shared">← Shared boards</Link><p role="alert">{error}</p></main>
  return <main className="discussion-workspace" onKeyDown={keyDown} onKeyUp={keyUp}>
    <header className="discussion-header">
      <div className="discussion-identity">
        <Link aria-label="Back to shared boards" className="editor-control" title="Shared boards" to="/shared"><Icon name="back" /></Link>
        <img alt="" aria-hidden="true" className="discussion-mark" height={24} src="/favicon.svg" width={24} />
        <h1 title={board.title}>{board.title}</h1>
        <span className="discussion-sync" data-state={synced ? pending ? 'pending' : 'synced' : 'offline'} role="status">
          <span aria-hidden="true" className="discussion-sync-dot" />{status} · {board.role}
        </span>
      </div>
      <div className="discussion-presence" aria-label="Collaborators online" role="group">
        {people.slice(0, 5).map((person, index) => <span className="discussion-avatar" key={person.id} title={person.self ? `${person.label} (you)` : person.label}
          style={{ background: avatarColors[index % avatarColors.length] }}>{initials(person.label)}</span>)}
        {people.length > 5 && <span className="discussion-avatar discussion-avatar-more">+{people.length - 5}</span>}
        {people.length > 1 && <span className="discussion-online">{people.length} online</span>}
      </div>
      <div className="discussion-actions">
        {canEdit && <>
          <IconButton disabled={!collaboration.history.undo} icon="undo" label="Undo" onClick={collaboration.undo} shortcut="Ctrl/⌘ Z" tipSide="below" />
          <IconButton disabled={!collaboration.history.redo} icon="redo" label="Redo" onClick={collaboration.redo} shortcut="Ctrl/⌘ Shift Z" tipSide="below" />
          <Separator />
        </>}
        <IconButton aria-expanded={helpOpen} className="discussion-help-button" icon="help" label="Keyboard shortcuts" onClick={() => setHelpOpen(open => !open)} shortcut="?" tipSide="below" />
        <Separator />
        <nav aria-label="Board panels" className="discussion-tabs">
          <PanelTab active={panelOpen && tab === 'discussion'} icon="comment" label="Comments" onClick={() => openPanel('discussion')} />
          {mayUseAi && <PanelTab active={panelOpen && tab === 'ai'} icon="sparkle" label="AI facilitator" onClick={() => openPanel('ai')} />}
          <PanelTab active={panelOpen && tab === 'tools'} icon="template" label="Templates" onClick={() => openPanel('tools')} />
          <PanelTab active={panelOpen && tab === 'history'} icon="clock" label="History" onClick={() => openPanel('history')} />
          <PanelTab active={panelOpen && tab === 'inbox'} badge={inbox.unread_count} icon="bell" label="Inbox" onClick={() => openPanel('inbox')} />
        </nav>
        {board.role === 'owner' && <button type="button" className="editor-primary discussion-share" aria-pressed={panelOpen && tab === 'sharing'}
          onClick={() => openPanel('sharing')}><Icon name="share" /><span className="discussion-share-label">Share</span></button>}
        <IconButton aria-pressed={panelOpen} icon="panel" label={panelOpen ? 'Hide side panel' : 'Show side panel'} onClick={() => setPanelOpen(open => !open)} tipSide="below" />
      </div>
    </header>
    <div className="discussion-layout" data-panel={panelOpen ? 'open' : 'closed'}>
      <div className="discussion-canvas" ref={canvas} tabIndex={-1} aria-label="Shared canvas"
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          const point = screenToWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top }, viewport)
          pointer.current = { point, inside: event.target instanceof HTMLCanvasElement }
          const now = performance.now()
          if (now - lastPointer.current < 85) return
          lastPointer.current = now
          collaboration.point(point)
        }} onPointerLeave={() => { pointer.current.inside = false; collaboration.point(null) }}>
        <BoardCanvas board={scene} interactive readOnly={!canEdit}
          activeTool={canEdit || tool === 'hand' ? tool : 'select'} selectedIds={selection} viewport={viewport}
          onSelect={select} onViewportChange={setViewport}
          shapeKind={shapeKind}
          onCreateObject={(kind, { x, y, w, h }) => {
            const object = kind === 'sticky' ? sticky({ x, y }, undefined, { w, h })
              : makeBox(kind, { x, y }, undefined, { w, h, ...(kind === 'rectangle' ? { shape: shapeKind } : {}) })
            if (!object) return ''
            edit({ type: 'object/added', object })
            setTool('select')
            return object.id
          }}
          onQuickConnect={(id, side) => {
            const source = objectIndex.get(id)
            if (!source || !isBoxObject(source)) return undefined
            const added = connectedCopy(source, side, objects)
            edit({ type: 'objects/added', objects: added })
            return added[0].id
          }} onCreateConnector={(start, end, arrow) => {
            const id = crypto.randomUUID()
            edit({ type: 'object/added', object: { id, type: 'connector', text: '', start, end,
              stroke: '#5953c8', strokeWidth: 2, arrowHead: arrow ? 'end' : 'none', routing: 'elbow' } })
            setTool('select')
            return id
          }} onMoveObjects={(ids, dx, dy) => edit({ type: 'objects/moved', ids, dx, dy })}
          onResizeObject={(id, bounds, fontSize) => edit([
            { type: 'object/geometryChanged', id, ...bounds },
            ...(fontSize ? [{ type: 'object/styleChanged', id, style: { fontSize } } satisfies BoardAction] : []),
          ])}
          onConnectorEndpointChange={(id, endpointName, endpoint) => edit({ type: 'connector/endpointChanged', id, endpointName, endpoint })}
          onTextChange={(id, text) => edit({ type: 'object/textChanged', id, text })}
          onTextEditEnd={collaboration.closeGroup} onBusyChange={setCanvasBusy} onRegisterCancel={fn => { cancel.current = fn }} />
        <BoardToolbar activeTool={canEdit || tool === 'hand' ? tool : 'select'} onChange={setTool} readOnly={!canEdit}
          shapeKind={shapeKind} onShapeKindChange={setShapeKind} />
        {selectionBounds && <SelectionToolbar bounds={selectionBounds} objects={selectedObjects} viewport={viewport} minTop={10}
          onChange={applyStyle} onCloseGroup={collaboration.closeGroup}
          onCopy={() => { clipboard.current = createClipboard(scene, selection); copiedText.current = null }}
          onDelete={deleteSelection} onDuplicate={duplicate}
          onLayerChange={direction => edit({ type: 'objects/layerChanged', ids: selection, direction })}
          onArrange={arrange}
          onResize={bounds => selectedObject && edit({ type: 'object/geometryChanged', id: selectedObject.id, ...bounds })}
          onComment={selectedObjects.length === 1 ? () => { setParams({}); setTab('discussion'); setPanelOpen(true) } : undefined} />}
        {synced && !objects.length && tool === 'select' && <section aria-label="Getting started" className="editor-empty discussion-empty">
          <h2>{canEdit ? 'Start with a template or a blank idea' : 'This board is empty'}</h2>
          <p>{canEdit ? 'Press N for a sticky note, paste a list to make one note per line, or pick a template.'
            : 'Editors can add content. You will see it here as soon as they do.'}</p>
          {canEdit && <div className="editor-empty-actions">
            <button className="editor-primary" type="button" onClick={() => insert([sticky(screenToWorld({ x: center().x - 110, y: center().y - 80 }, viewport))!])}>
              <Icon name="sticky" /> Add a sticky note</button>
            {TEMPLATES.filter(item => ['retro', 'brainstorm', 'kanban'].includes(item.id)).map(item => (
              <button className="editor-secondary" key={item.id} type="button"
                onClick={() => insert(item.build(screenToWorld(center(), viewport)), true)}><Icon name="template" /> {item.name}</button>))}
            <button className="editor-secondary" type="button" onClick={() => { setTab('tools'); setPanelOpen(true) }}>Browse all templates</button>
          </div>}
        </section>}
        {minimapOpen && objects.length > 0 && <Minimap objects={objects} viewport={viewport} width={canvasSize.width} height={canvasSize.height} onNavigate={setViewport} />}
        <ZoomControls viewport={viewport} onChange={setViewport} getCenter={center}
          hasObjects={objects.length > 0} hasSelection={selection.length > 0} onFitAll={() => fit()} onFitSelection={() => fit(selection)}
          minimapOpen={minimapOpen} onToggleMinimap={() => setMinimapOpen(open => !open)} />
        {helpOpen && <ShortcutsPanel canEdit={canEdit} onClose={() => setHelpOpen(false)} />}
        {toast && <p className="editor-surface discussion-toast" role="status">{toast}</p>}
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
      {panelOpen && <aside className="discussion-panel" aria-label={tabLabels[tab]}>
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
            {mayUseAi && <TemplateGallery disabled={!canEdit} onInsert={item => insert(item.build(screenToWorld(center(), viewport)), true)} />}
            <h2 className="discussion-tool-heading">Export board</h2>
            <p className="discussion-context">Download everything on the board as an image or document.</p>
            <div className="discussion-export">{(['png', 'svg', 'pdf'] as const).map(format => (
              <button key={format} className={buttons} type="button" disabled={!ready || busy}
                onClick={() => run(() => exportBoard(objects, board.title, format))}><Icon name="export" />{format.toUpperCase()}</button>
            ))}</div>
            {mayUseAi && <VoiceSticky boardId={board.id} ready={canEdit && synced} onInsert={text => {
              insert([sticky(screenToWorld(center(), viewport), text)!])
            }} />}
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
            : <p className="discussion-context">Select an object on the board to start a discussion about it.</p>)}
          {!listing.threads.length && <p className="discussion-context">No discussions yet.</p>}
          {listing.threads.map(item => <button type="button" className="discussion-item" key={item.id} onClick={() => openThread(item.id)}>
            <strong>{objectIndex.get(item.object_id)?.text || (!synced ? 'Object discussion' : objectIndex.has(item.object_id) ? 'Untitled object' : 'Object deleted')}</strong>
            <small>{item.resolved_at ? 'Resolved' : 'Open'}</small>
          </button>)}
          {listing.next_before && <button type="button" className={buttons} disabled={busy} onClick={() => run(async () => {
            const data = await api<Threads>(`${base}/threads${older(listing.next_before)}`)
            setListing(current => ({ ...data, threads: merge(current.threads, data.threads, item => item.id) }))
          })}>Older threads</button>}
        </>}
      </aside>}
    </div>
  </main>
}

const shortcutGroups: [string, [string, string][]][] = [
  ['Tools', [['Select', 'V'], ['Pan (hold)', 'H or Space'], ['Sticky note', 'N'], ['Text', 'T'], ['Shape / ellipse', 'R / O'],
    ['Connector / arrow', 'L / A'], ['Frame', 'F'], ['Edit selected text', 'Enter'],
    ['Draw at any size', 'Drag with a tool'], ['Equal sides / from centre', 'Hold Shift / Alt while drawing'],
    ['Add a connected shape', 'Click a + handle'], ['Draw an arrow from a shape', 'Drag a + handle']]],
  ['View', [['Zoom in / out', 'Ctrl/⌘ + / −'], ['Zoom to 100%', 'Ctrl/⌘ 0'], ['Fit all / selection', 'Shift 1 / Shift 2'],
    ['Pan', 'Trackpad scroll or Shift + wheel'], ['Zoom', 'Mouse wheel, pinch, or Ctrl + scroll'], ['Toggle minimap', 'M']]],
  ['Edit', [['Copy / cut / paste', 'Ctrl/⌘ C / X / V'], ['Paste a list', 'One sticky per line'], ['Duplicate', 'Ctrl/⌘ D'],
    ['Nudge', 'Arrow keys (Shift ×10)'], ['Text size', 'Ctrl/⌘ Shift < / >'], ['Bring forward / back', 'Ctrl/⌘ ] / ['],
    ['Keep ratio / resize from centre', 'Hold Shift / Alt'], ['Move without snapping', 'Hold Ctrl/⌘ while dragging'], ['Undo / redo', 'Ctrl/⌘ Z / Shift Z'], ['Select all', 'Ctrl/⌘ A'],
    ['Delete', 'Delete or Backspace']]],
]

function ShortcutsPanel({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }): ReactNode {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return <section aria-label="Keyboard shortcuts" className="editor-surface editor-help discussion-help" ref={ref} role="dialog" tabIndex={-1}
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
    <div className="editor-help-heading">
      <h2>Keyboard shortcuts</h2>
      <IconButton icon="close" label="Close keyboard shortcuts" onClick={onClose} tipSide="below" />
    </div>
    {shortcutGroups.filter(([group]) => canEdit || group === 'View').map(([group, items]) => <div key={group}>
      <h3>{group}</h3>
      <dl>{items.map(([action, keys]) => <div key={action}><dt>{action}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
    </div>)}
    <p>Shortcuts pause while you type in a text field.</p>
  </section>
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
