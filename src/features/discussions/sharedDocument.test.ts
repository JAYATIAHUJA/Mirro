import 'fake-indexeddb/auto'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { expect, test } from 'vitest'
import { boardSvg } from '../board/boardExport'
import { makeTemplate } from './boardTemplates'
import { editorOrigin, editSharedObjects, makeBox, readSharedObjects, sharedObjects } from './sharedDocument'

test('an offline edit survives reopening, merges with a peer, and leaves peer changes intact on undo', async () => {
  const first = new Y.Doc(), peer = new Y.Doc(), reopened = new Y.Doc()
  const key = crypto.randomUUID()
  const storage = new IndexeddbPersistence(key, first)
  await storage.whenSynced
  const note = makeBox('sticky', { x: 90, y: 0 }, 'ABCDE')!
  const localUndo = new Y.UndoManager(sharedObjects(first), { trackedOrigins: new Set([editorOrigin]) })
  try {
    editSharedObjects(first, { type: 'object/added', object: note })
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(first))
    localUndo.stopCapturing()
    editSharedObjects(first, { type: 'object/textChanged', id: note.id, text: 'ABxCDE' })
    editSharedObjects(peer, { type: 'object/textChanged', id: note.id, text: 'ABCE' })
    editSharedObjects(peer, { type: 'objects/moved', ids: [note.id], dx: 27, dy: 8 })
    await storage.destroy()
    const restored = new IndexeddbPersistence(key, reopened)
    try {
      await restored.whenSynced
      expect(readSharedObjects(reopened)[0].text).toBe('ABxCDE')
      Y.applyUpdate(reopened, Y.encodeStateAsUpdate(peer))
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(reopened))
      expect(readSharedObjects(peer)[0]).toMatchObject({ text: 'ABxCE', x: 117, y: 8 })
      expect(readSharedObjects(reopened)).toEqual(readSharedObjects(peer))
    } finally { await restored.clearData() }
    Y.applyUpdate(first, Y.encodeStateAsUpdate(peer))
    localUndo.undo()
    expect(readSharedObjects(first)[0]).toMatchObject({ text: 'ABCE', x: 117, y: 8 })
    localUndo.redo()
    expect(readSharedObjects(first)[0]).toMatchObject({ text: 'ABxCE', x: 117, y: 8 })
  } finally { localUndo.destroy(); first.destroy(); peer.destroy(); reopened.destroy() }
})

test('templates are one undoable batch and SVG safely exports text, frames and bound line geometry', () => {
  const doc = new Y.Doc()
  const undo = new Y.UndoManager(sharedObjects(doc), { trackedOrigins: new Set([editorOrigin]) })
  try {
    const retro = makeTemplate('retro', { x: 0, y: 0 })
    const journey = makeTemplate('journey', { x: 1500, y: 0 })
    expect([retro.length, journey.length]).toEqual([6, 8])
    editSharedObjects(doc, { type: 'objects/added', objects: retro })
    expect(readSharedObjects(doc).filter(shape => shape.type === 'sticky').map(shape => shape.frameId).sort())
      .toEqual(retro.filter(shape => shape.type === 'frame').map(shape => shape.id).sort())
    undo.undo()
    expect(readSharedObjects(doc)).toHaveLength(0)
    undo.redo()
    expect(readSharedObjects(doc)).toHaveLength(6)
    const frame = retro[0]
    editSharedObjects(doc, { type: 'object/added', object: {
      id: 'line', type: 'connector', text: '<script>alert(1)</script>', arrowHead: 'end', stroke: '#ffffff', strokeWidth: 2,
      start: { kind: 'bound', targetId: frame.id, anchor: { u: .5, v: .5 } },
      end: { kind: 'free', x: 900, y: 400 },
    } })
    const { svg, width } = boardSvg(readSharedObjects(doc), '<&')
    expect(width).toBeGreaterThan(900)
    expect(svg).toContain('<title>&lt;&amp;</title>')
    expect(svg).toMatch(/<path d="M[^"]* L900 400"/)
    expect(svg).toContain('&lt;script&gt;')
    expect(svg).not.toContain('<script>')
  } finally { undo.destroy(); doc.destroy() }
})

test('stacking order survives sync: new objects land on top and layer changes persist for peers', () => {
  const doc = new Y.Doc(), peer = new Y.Doc()
  try {
    const a = { ...makeBox('sticky', { x: 0, y: 0 }, 'a')!, id: 'ffff' }
    const b = { ...makeBox('sticky', { x: 10, y: 10 }, 'b')!, id: '0000' }
    editSharedObjects(doc, { type: 'object/added', object: a })
    editSharedObjects(doc, { type: 'object/added', object: b })
    expect(readSharedObjects(doc).map(item => item.text)).toEqual(['a', 'b'])
    editSharedObjects(doc, { type: 'objects/layerChanged', ids: ['ffff'], direction: 'forward' })
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc))
    expect(readSharedObjects(peer).map(item => item.text)).toEqual(['b', 'a'])
  } finally { doc.destroy(); peer.destroy() }
})
