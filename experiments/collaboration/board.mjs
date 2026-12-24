import * as Y from 'yjs'

export function createBoard(document = new Y.Doc()) {
  const objects = document.getMap('objects')
  const localEdit = Symbol('local board edit')
  const sampleImport = Symbol('sample import')
  const history = new Y.UndoManager(objects, {
    trackedOrigins: new Set([localEdit]),
    captureTimeout: 0,
  })

  function add(kind, id, position, text = '') {
    if (objects.has(id)) return
    const object = new Y.Map(Object.entries({ kind, position, fill: 'amber' }))
    if (kind === 'note') {
      const content = new Y.Text()
      if (text) content.insert(0, text)
      object.set('text', content)
    }
    if (kind === 'connector') object.set('endpoint', null)
    objects.set(id, object)
  }

  return {
    document,
    objects,
    history,
    loadSample() {
      document.transact(() => {
        add('note', 'sample', { x: 24, y: 26 }, 'ABCDE')
        add('card', 'target', { x: 58, y: 55 })
        add('connector', 'link', { x: 34, y: 66 })
      }, sampleImport)
    },
    create(kind, id, position) {
      document.transact(() => add(kind, id, position), localEdit)
    },
    set(id, field, value) {
      document.transact(() => objects.get(id)?.set(field, value), localEdit)
    },
    editText(id, index, remove, insert) {
      const text = objects.get(id)?.get('text')
      if (!(text instanceof Y.Text)) return
      document.transact(() => {
        if (remove) text.delete(index, remove)
        if (insert) text.insert(index, insert)
      }, localEdit)
    },
    snapshot() {
      return [...objects.keys()].sort().map((id) => ({ id, ...objects.get(id).toJSON() }))
    },
  }
}
