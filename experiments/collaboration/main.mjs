import { createClient } from './client.mjs'

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((el) => [el.id, el]))
const params = new URLSearchParams(location.search)
const room = params.get('room') ?? `demo-${crypto.randomUUID()}`
const name = (params.get('name') ?? 'Ada').trim().slice(0, 32) || 'Ada'
if (!/^demo-[a-z0-9-]{1,64}$/.test(room)) {
  ui.status.textContent = 'Invalid room name'
} else {
  start()
}

function start() {
  const link = new URL(location.href)
  link.search = new URLSearchParams({ room, name })
  history.replaceState(null, '', link)
  link.searchParams.set('name', name === 'Ada' ? 'Lin' : 'Ada')
  ui.peer.href = link.href

  const client = createClient({
    url: 'ws://127.0.0.1:5191',
    room,
    name,
    onConnection: renderConnection,
  })
  const { board, awareness } = client
  let selected = ''
  let target = ''
  let composition = null
  ui.session.textContent = `${name} · ${room} · client ${board.document.clientID}`

  function renderConnection({ status, synced }) {
    ui.status.textContent = status === 'connected'
      ? (synced ? 'Connected · room synced' : 'Connected · syncing room')
      : (status === 'disconnected' ? 'Offline · edits stay in this tab' : 'Connecting')
    ui.network.textContent = status === 'disconnected' ? 'Reconnect' : 'Disconnect'
    ui.network.disabled = status === 'connecting'
    ui.sample.disabled = !synced
  }

  function renderDocument() {
    const snapshot = board.snapshot()
    const current = snapshot.find(({ id }) => id === selected)
    ui.selection.replaceChildren(new Option('Choose an object', ''), ...snapshot.map(({ id, kind }) => new Option(`${kind} · ${id.slice(0, 8)}`, id)))
    ui.selection.value = current ? selected : ''
    ui.target.replaceChildren(new Option('Choose a target', ''), ...snapshot.filter(({ kind }) => kind !== 'connector').map(({ id }) => new Option(id.slice(0, 8), id)))
    ui.target.value = target
    ui.bind.disabled = !ui.target.value || !snapshot.some(({ id }) => id === 'link')
    ui.move.disabled = ui.iris.disabled = ui.mint.disabled = !current
    ui.text.disabled = current?.kind !== 'note'
    const value = current?.text ?? ''
    if (!composition && ui.text.value !== value) ui.text.value = value
    ui.projection.textContent = JSON.stringify(snapshot, null, 2)

    ui.objects.replaceChildren(...snapshot.map(({ id, kind, position, fill, text, endpoint }) => {
      const object = document.createElement('button')
      object.className = 'object'
      object.dataset.id = id
      object.dataset.fill = fill
      object.textContent = kind === 'note' ? text || 'Empty note'
        : kind === 'connector' ? `Link → ${endpoint?.targetId.slice(0, 8) ?? 'unbound'}`
          : `Card · ${id.slice(0, 8)}`
      object.setAttribute('aria-pressed', id === selected)
      place(object, position)
      object.onclick = () => { selected = id; renderDocument() }
      return object
    }))
  }

  function renderPresence() {
    const peers = [...awareness.getStates()].filter(([id, state]) =>
      id !== board.document.clientID && typeof state.name === 'string')
    ui.people.textContent = peers.length ? `Collaborators: ${peers.map(([, state]) => state.name).join(', ')}` : 'No collaborators'
    ui.cursors.replaceChildren(...peers.flatMap(([, { name: label, cursor }]) => {
      if (!Number.isFinite(cursor?.x) || !Number.isFinite(cursor?.y)) return []
      const marker = document.createElement('span')
      marker.className = 'cursor'
      marker.textContent = `↖ ${label}`
      place(marker, cursor)
      return [marker]
    }))
  }

  const renderUndo = () => { ui.undo.disabled = !board.history.canUndo() }
  for (const event of ['stack-item-added', 'stack-item-popped', 'stack-cleared']) {
    board.history.on(event, renderUndo)
  }
  board.objects.observeDeep(renderDocument)
  awareness.on('change', renderPresence)
  ui.network.onclick = async () => {
    if (client.connection().status !== 'disconnected') {
      client.disconnect()
    } else {
      try { await client.connect() } catch { /* Status comes from provider events. */ }
    }
  }
  ui.sample.onclick = () => board.loadSample()
  ui.undo.onclick = () => board.history.undo()
  for (const kind of ['card', 'note']) {
    ui[kind].onclick = () => {
      selected = crypto.randomUUID()
      const offset = board.objects.size % 6
      board.create(kind, selected, { x: 7 + 12 * offset, y: 12 + 8 * offset })
    }
  }
  ui.selection.onchange = () => { selected = ui.selection.value; renderDocument() }
  ui.target.onchange = () => { target = ui.target.value; renderDocument() }
  ui.move.onclick = () => {
    const { x, y } = board.objects.get(selected).get('position')
    board.set(selected, 'position', { x: x >= 76 ? 7 : x + 8, y })
  }
  ui.iris.onclick = () => board.set(selected, 'fill', 'iris')
  ui.mint.onclick = () => board.set(selected, 'fill', 'mint')
  ui.bind.onclick = () => board.set('link', 'endpoint', { targetId: target, anchor: 'east' })
  ui.text.oninput = () => {
    if (!composition) applyNoteEdit()
  }
  ui.text.oncompositionstart = () => {
    composition = { id: selected, text: noteText() }
  }
  ui.text.oncompositionend = () => {
    const unchanged = composition?.id === selected && composition.text === noteText()
    composition = null
    // This demo does not rebase an IME edit over intervening remote text.
    if (unchanged) applyNoteEdit()
    else renderDocument()
  }
  ui.board.onpointermove = ({ clientX, clientY }) => {
    if (client.connection().status !== 'connected') return
    const { left, top, width, height } = ui.board.getBoundingClientRect()
    client.cursor({ x: (clientX - left) / width * 100, y: (clientY - top) / height * 100 })
  }
  ui.board.onpointerleave = () => client.cursor(null)
  renderConnection(client.connection())
  renderDocument()
  renderPresence()

  function noteText() {
    return board.objects.get(selected)?.get('text')?.toString() ?? ''
  }

  function applyNoteEdit() {
    const before = [...noteText()]
    const after = [...ui.text.value]
    let first = 0
    while (first < before.length && before[first] === after[first]) first++
    let oldEnd = before.length
    let newEnd = after.length
    while (oldEnd > first && newEnd > first && before[oldEnd - 1] === after[newEnd - 1]) {
      oldEnd--
      newEnd--
    }
    board.editText(selected, before.slice(0, first).join('').length,
      before.slice(first, oldEnd).join('').length, after.slice(first, newEnd).join(''))
  }
}

function place(element, { x, y }) {
  element.style.left = `${x}%`
  element.style.top = `${y}%`
}
