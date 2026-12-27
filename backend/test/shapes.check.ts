import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as Y from 'yjs'
import { createObject, patchObject, project } from '../src/boards/canvas-model.ts'

const rect = { type: 'rect', x: 0, y: 0, w: 120, h: 80, text: '' }

test('shapes and border patterns are validated', () => {
  const doc = new Y.Doc()
  createObject(doc, 'diamond', { ...rect, shape: 'diamond', strokeStyle: 'dashed' })
  createObject(doc, 'line', { type: 'connector', text: '', start: { kind: 'free', x: 0, y: 0 },
    end: { kind: 'free', x: 10, y: 10 }, strokeStyle: 'dotted' })
  assert.deepEqual(project(doc).map(({ id, shape, strokeStyle }) => ({ id, shape, strokeStyle })), [
    { id: 'diamond', shape: 'diamond', strokeStyle: 'dashed' },
    { id: 'line', shape: undefined, strokeStyle: 'dotted' },
  ])
  for (const bad of [
    { ...rect, shape: 'blob' },
    { ...rect, strokeStyle: 'wavy' },
    { ...rect, type: 'sticky', shape: 'diamond' },
    { ...rect, shape: 7 },
  ]) assert.throws(() => createObject(doc, 'bad', bad), { statusCode: 400 })
  patchObject(doc, 'diamond', { shape: 'cylinder', strokeStyle: 'solid' })
  assert.equal(project(doc).find(object => object.id === 'diamond')?.shape, 'cylinder')
  assert.throws(() => patchObject(doc, 'diamond', { shape: 'blob' }), { statusCode: 400 })
  patchObject(doc, 'line', { routing: 'elbow' })
  assert.equal(project(doc).find(object => object.id === 'line')?.routing, 'elbow')
  assert.throws(() => patchObject(doc, 'line', { routing: 'zigzag' }), { statusCode: 400 })
  assert.throws(() => patchObject(doc, 'diamond', { routing: 'curved' }), { statusCode: 400 })
})
