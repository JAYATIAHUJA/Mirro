import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import * as Y from 'yjs'
import { createBoard } from './board.mjs'
import { createClient } from './client.mjs'
import { createSyncServer } from './server.mjs'

async function until(description, check) {
  const end = Date.now() + 4000
  while (!check()) {
    assert.ok(Date.now() < end, `Timed out: ${description}`)
    await delay(10)
  }
}

const position = { x: 10, y: 20 }
const get = (client, id) => client.board.snapshot().find((object) => object.id === id)
const projection = (client) => JSON.stringify(client.board.snapshot())

test('undo does not capture an import or a hydrated update', () => {
  const source = createBoard()
  const hydrated = createBoard()
  try {
    source.loadSample()
    source.loadSample()
    assert.equal(source.objects.size, 3)
    assert.equal(source.history.canUndo(), false)
    Y.applyUpdate(hydrated.document, Y.encodeStateAsUpdate(source.document), 'hydrate')
    assert.deepEqual(hydrated.snapshot(), source.snapshot())
    assert.equal(hydrated.history.canUndo(), false)
    hydrated.editText('sample', 2, 1, 'x')
    assert.equal(hydrated.history.canUndo(), true)
    hydrated.history.undo()
    assert.deepEqual(hydrated.snapshot(), source.snapshot())
    assert.equal(hydrated.history.canUndo(), false)
  } finally {
    source.document.destroy()
    hydrated.document.destroy()
  }
})

test('two WebSocket clients merge offline objects, fields, bindings and text; awareness and undo stay separate', { timeout: 15000 }, async () => {
  const server = createSyncServer(0)
  await server.listen()
  const url = `ws://127.0.0.1:${server.address.port}`
  const room = 'demo-network-test'
  const left = createClient({ room, name: 'Ada', url })
  const right = createClient({ room, name: 'Lin', url })
  const otherRoom = createClient({ room: 'demo-other', name: 'Other', url })
  try {
    assert.notEqual(left.board.document.clientID, right.board.document.clientID)
    await until('all clients synced', () => [left, right, otherRoom].every((client) => client.connection().synced))
    assert.equal(server.address.address, '127.0.0.1')
    left.board.loadSample()
    await until('sample on right', () => get(right, 'sample')?.text === 'ABCDE')
    assert.equal(otherRoom.board.objects.size, 0)
    assert.equal(left.board.history.canUndo(), false)
    assert.equal(right.board.history.canUndo(), false)

    const leftId = left.board.document.clientID
    const rightId = right.board.document.clientID
    left.cursor(position)
    await until('named cursor on right', () => right.awareness.getStates().get(leftId)?.cursor?.x === 10)
    assert.deepEqual(right.awareness.getStates().get(leftId), { name: 'Ada', cursor: position })
    assert.equal(otherRoom.awareness.getStates().size, 1)
    assert.ok(!projection(right).includes('Ada'))

    left.disconnect()
    await until('left offline and absent on right', () => left.connection().status === 'disconnected' && !right.awareness.getStates().has(leftId))
    assert.equal(left.connection().synced, false)
    assert.equal(right.connection().synced, true)
    left.board.create('card', 'left-card', position)
    right.board.create('card', 'right-card', position)
    left.board.set('sample', 'fill', 'iris')
    right.board.set('sample', 'position', position)
    left.board.set('target', 'fill', 'iris')
    right.board.set('target', 'fill', 'mint')
    left.board.set('link', 'endpoint', { targetId: 'left-card', anchor: 'east' })
    right.board.set('link', 'endpoint', { targetId: 'right-card', anchor: 'west' })
    left.board.editText('sample', 2, 0, 'x')
    right.board.editText('sample', 3, 1, '')
    assert.equal(get(left, 'sample').text, 'ABxCDE')
    assert.equal(get(right, 'sample').text, 'ABCE')
    assert.equal(get(left, 'right-card'), undefined)
    assert.equal(get(right, 'left-card'), undefined)

    await left.connect()
    await until('reconnect and converged projections', () => left.connection().synced && projection(left) === projection(right))
    assert.deepEqual(get(left, 'sample'), { id: 'sample', kind: 'note', position, fill: 'iris', text: 'ABxCE' })
    assert.deepEqual(get(left, 'left-card').position, position)
    assert.deepEqual(get(left, 'right-card').position, position)
    // These writes are concurrent from the same baseline; the larger client ID wins this map-key conflict.
    const leftWins = leftId > rightId
    assert.equal(get(left, 'target').fill, leftWins ? 'iris' : 'mint')
    assert.deepEqual(get(left, 'link').endpoint, leftWins
      ? { targetId: 'left-card', anchor: 'east' }
      : { targetId: 'right-card', anchor: 'west' })
    await until('left presence restored', () => right.awareness.getStates().get(leftId)?.name === 'Ada')

    left.board.history.undo()
    await until('left-only undo received on right', () => get(right, 'sample').text === 'ABCE')
    assert.equal(projection(left), projection(right))
    assert.ok(get(right, 'right-card'))
    assert.equal(get(right, 'sample').fill, 'iris')
    assert.deepEqual(get(right, 'sample').position, position)
  } finally {
    left.destroy()
    right.destroy()
    otherRoom.destroy()
    await server.destroy()
  }
})
