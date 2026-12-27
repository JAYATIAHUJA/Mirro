import { describe, expect, it } from 'vitest'
import { createClipboard } from './boardOperations'
import type { BoardState, CanvasObject, StickyNoteObject } from './model'
import {
  boundsOf, objectsFromText, parseClipboard, pastedItems, pasteClipboard, serializeClipboard,
} from './pasteContent'
import { fontShortcut, stepFontSize, viewShortcut } from './viewShortcuts'

const note = (id: string, x: number, y: number): StickyNoteObject => ({
  id, type: 'sticky', x, y, w: 200, h: 100, text: id, fill: '#f6e8b6', stroke: '#e5d7a8', strokeWidth: 1,
  textColor: '#28272e', fontSize: 15, textAlign: 'left',
})
let next = 0
const make = (tool: 'sticky' | 'text', point: { x: number; y: number }, text: string): CanvasObject => tool === 'sticky'
  ? { ...note(`n${next++}`, point.x, point.y), text, w: 220, h: 160 }
  : { id: `t${next++}`, type: 'text', x: point.x, y: point.y, w: 240, h: 64, text, textColor: '#28272e', fontSize: 20, textAlign: 'left' }

describe('board paste', () => {
  const board: BoardState = { title: 'b', objects: [note('a', 0, 0), note('b', 300, 0), {
    id: 'line', type: 'connector', text: '', stroke: '#5953c8', strokeWidth: 2, arrowHead: 'end',
    start: { kind: 'bound', targetId: 'a', anchor: { u: 1, v: 0.5 } }, end: { kind: 'bound', targetId: 'b', anchor: { u: 0, v: 0.5 } },
  }] }

  it('round-trips copied objects through the system clipboard and centres them on the cursor at original size', () => {
    const copied = createClipboard(board, ['a', 'b', 'line'])!
    const parsed = parseClipboard(serializeClipboard(copied))!
    expect(parsed.objects).toHaveLength(3)
    const pasted = pasteClipboard(board, parsed, { x: 1000, y: 1000 })
    const bounds = boundsOf(pasted, [...board.objects, ...pasted])!
    expect(bounds).toEqual({ x: 750, y: 950, w: 500, h: 100 })
    const line = pasted.find(item => item.type === 'connector')!
    const start = line.type === 'connector' ? line.start : null
    expect(start?.kind === 'bound' && pasted.some(item => item.id === start.targetId)).toBe(true)
    expect(pasted.every(item => !board.objects.some(existing => existing.id === item.id))).toBe(true)
  })

  it('cascades a paste without a target point, like duplicate', () => {
    const copied = createClipboard(board, ['a'])!
    expect(pasteClipboard(board, copied)[0]).toMatchObject({ x: 24, y: 24, w: 200, h: 100 })
  })

  it('rejects clipboard JSON that is not Mirro data and strips unknown fields', () => {
    expect(parseClipboard('hello')).toBeNull()
    expect(parseClipboard(JSON.stringify({ mirro: 1, objects: [{ id: 'x', type: 'image', text: '' }], connectorPoints: [] }))).toBeNull()
    const parsed = parseClipboard(JSON.stringify({ mirro: 1, connectorPoints: [], objects: [
      { ...note('x', 0, 0), evil: '<script>', fill: 'red', rotation: 45 },
    ] }))!
    expect(parsed.objects[0]).not.toHaveProperty('evil')
    expect(parsed.objects[0]).not.toHaveProperty('rotation')
    expect(parsed.objects[0]).toMatchObject({ fill: '#fffefa', type: 'sticky' })
  })

  it('turns a pasted list into one sticky note per line in a centred grid', () => {
    expect(pastedItems('- one\n* two\n\n3. three\n[x] four')).toEqual(['one', 'two', 'three', 'four'])
    const notes = objectsFromText('Alpha\nBeta\nGamma\nDelta', { x: 0, y: 0 }, make, '#aacdf0')
    expect(notes.map(item => item.type)).toEqual(['sticky', 'sticky', 'sticky', 'sticky'])
    expect(notes.every(item => item.type === 'sticky' && item.fill === '#aacdf0')).toBe(true)
    const bounds = boundsOf(notes, notes)!
    expect(Math.round(bounds.x + bounds.w / 2)).toBe(0)
    expect(Math.round(bounds.y + bounds.h / 2)).toBe(0)
  })

  it('turns one line into a text box sized to its content and grows long notes', () => {
    const [text] = objectsFromText('Short label', { x: 0, y: 0 }, make)
    expect(text).toMatchObject({ type: 'text', text: 'Short label' })
    expect(text!.type === 'text' && text.w < 240).toBe(true)
    const [, long] = objectsFromText(`a\n${'word '.repeat(120)}`, { x: 0, y: 0 }, make)
    expect(long!.type === 'sticky' && long.h > 160).toBe(true)
  })
})

describe('shortcuts', () => {
  const key = (key: string, code: string, mods: Partial<KeyboardEvent> = {}) =>
    ({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods })
  it('maps zoom and fit keys', () => {
    expect(viewShortcut(key('=', 'Equal', { ctrlKey: true }))).toBe('zoom-in')
    expect(viewShortcut(key('-', 'Minus', { metaKey: true }))).toBe('zoom-out')
    expect(viewShortcut(key('0', 'Digit0', { ctrlKey: true }))).toBe('zoom-reset')
    expect(viewShortcut(key('!', 'Digit1', { shiftKey: true }))).toBe('fit-all')
    expect(viewShortcut(key('@', 'Digit2', { shiftKey: true }))).toBe('fit-selection')
    expect(viewShortcut(key('1', 'Digit1'))).toBeNull()
  })
  it('steps text sizes', () => {
    expect(fontShortcut(key('>', 'Period', { ctrlKey: true, shiftKey: true }))).toBe(1)
    expect(fontShortcut(key('<', 'Comma', { ctrlKey: true, shiftKey: true }))).toBe(-1)
    expect(stepFontSize(15, 1)).toBe(16)
    expect(stepFontSize(15, -1)).toBe(14)
    expect(stepFontSize(96, 1)).toBe(96)
  })
})
