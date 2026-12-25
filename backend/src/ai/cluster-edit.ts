import type { PoolClient } from 'pg'
import type * as Y from 'yjs'
import { CanvasError, createObject, objectsOf, project } from '../boards/canvas-model.ts'
import { sourceVersion, validateClusters, type Projected, type Theme } from './contracts.ts'

type Point = { x: number; y: number; frameId?: string }
type Box = { x: number; y: number; w: number; h: number }
type NoteChange = { id: string; before: Point; after: Point }
type Receipt = { notes: NoteChange[]; frames: { id: string; version: string }[] }
const point = (note: Projected): Point => ({ x: Number(note.x), y: Number(note.y),
  ...(typeof note.frameId === 'string' ? { frameId: note.frameId } : {}) })
const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y && a.frameId === b.frameId
const gap = 32
const world = 1e7
const box = (item: Projected): Box => ({ ...point(item), w: Number(item.w), h: Number(item.h) })

function layout(themes: Theme[], all: Projected[], notes: Map<string, Projected>) {
  const panels = themes.map(theme => {
    const boxes = theme.note_ids.map(id => box(notes.get(id)!))
    const cols = Math.min(3, Math.ceil(Math.sqrt(boxes.length)))
    const cellW = Math.max(...boxes.map(b => b.w)) + gap
    const cellH = Math.max(...boxes.map(b => b.h)) + gap
    return { theme, cols, cellW, cellH, w: Math.max(280, cols * cellW + gap), h: Math.ceil(boxes.length / cols) * cellH + 72 }
  })
  const cols = Math.min(3, Math.ceil(Math.sqrt(panels.length)))
  const widths = Array.from({ length: cols }, (_, i) => Math.max(...panels.filter((_, j) => j % cols === i).map(p => p.w)))
  const rows = Array.from({ length: Math.ceil(panels.length / cols) }, (_, i) =>
    Math.max(...panels.slice(i * cols, (i + 1) * cols).map(p => p.h)))
  const sum = (values: number[]) => values.reduce((total, value) => total + value + gap, 0)
  const w = sum(widths) - gap, h = sum(rows) - gap
  const selected = [...notes.values()].map(box)
  const obstacles = all.filter(item => item.type !== 'connector' && !notes.has(item.id)).map(box)
  const occupied = obstacles.length ? obstacles : selected
  const left = occupied.reduce((n, b) => Math.min(n, b.x), world)
  const right = occupied.reduce((n, b) => Math.max(n, b.x + b.w), -world)
  const top = occupied.reduce((n, b) => Math.min(n, b.y), world)
  const bottom = occupied.reduce((n, b) => Math.max(n, b.y + b.h), -world)
  const x = Math.min(...selected.map(b => b.x)), y = Math.min(...selected.map(b => b.y))
  const anchor = [[x, y], [right + gap, y], [x, bottom + gap], [left - gap - w, y], [x, top - gap - h]]
    .find(([x, y]) => x >= -world && y >= -world && x + w <= world && y + h <= world
      && obstacles.every(b => x + w <= b.x || b.x + b.w <= x || y + h <= b.y || b.y + b.h <= y))
  if (!anchor || panels.some(p => p.w > world || p.h > world)) throw new CanvasError(422)
  return panels.map((panel, i) => ({
    ...panel, x: anchor[0] + sum(widths.slice(0, i % cols)), y: anchor[1] + sum(rows.slice(0, Math.floor(i / cols))),
  }))
}

function move(doc: Y.Doc, id: string, position: Point) {
  const note = objectsOf(doc).get(id)!
  note.set('x', position.x)
  note.set('y', position.y)
  if (position.frameId) note.set('frameId', position.frameId)
  else note.delete('frameId')
}

export async function clusterEdit(client: PoolClient, doc: Y.Doc, board: string, actor: string, id: string, undo: boolean) {
  const { rows: [job] } = await client.query<{
    status: string; selected_ids: string[]; source_version: string; result: unknown; application: Receipt | null; undone_at: Date | null
  }>(`
    SELECT status, selected_ids, source_version, result, application, undone_at
    FROM ai_jobs WHERE id = $1 AND board_id = $2 AND requester_id = $3 AND kind = 'cluster' FOR UPDATE
  `, [id, board, actor])
  if (!job) throw new CanvasError(404)
  if (job.status !== 'completed') throw new CanvasError(409)
  if (undo ? job.undone_at : job.application) return { applied: true, undone: Boolean(job.undone_at) }
  const all: Projected[] = project(doc)
  const byId = new Map(all.map(item => [item.id, item]))
  if (undo) {
    const receipt = job.application
    if (!receipt) throw new CanvasError(409)
    const movedIds = new Set(receipt.notes.map(note => note.id))
    const frames = new Set(receipt.frames.map(frame => frame.id))
    const otherUsesFrame = all.some(item => (!movedIds.has(item.id) && frames.has(String(item.frameId)))
      || [item.start, item.end].some(end => end && typeof end === 'object' && 'targetId' in end && frames.has(String(end.targetId))))
    if (otherUsesFrame || receipt.frames.some(frame => {
      const existing = byId.get(frame.id)
      return !existing || sourceVersion([existing]) !== frame.version
    }) || receipt.notes.some(note => {
      const existing = byId.get(note.id)
      return !existing || existing.type !== 'sticky' || !samePoint(point(existing), note.after)
        || (note.before.frameId && byId.get(note.before.frameId)?.type !== 'frame')
    })) throw new CanvasError(409)
    doc.transact(() => {
      for (const note of receipt.notes) move(doc, note.id, note.before)
      for (const frame of receipt.frames) objectsOf(doc).delete(frame.id)
    })
    await client.query('UPDATE ai_jobs SET undone_at = clock_timestamp() WHERE id = $1', [id])
    return { applied: true, undone: true }
  }
  const selected = new Set(job.selected_ids)
  const notes = all.filter(item => selected.has(item.id))
  const result = validateClusters(job.result, job.selected_ids)
  if (!result || notes.length !== selected.size || notes.some(note => note.type !== 'sticky')
    || sourceVersion(notes) !== job.source_version) throw new CanvasError(409)
  const noteIndex = new Map(notes.map(note => [note.id, note]))
  const panels = layout(result.themes, all, noteIndex)
  const receipt: Receipt = { notes: [], frames: [] }
  const frames = panels.map((p, i) => ({ ...p, id: `ai-frame-${id}-${i}` }))
  if (all.length + frames.length > 10_000 || frames.some(frame => byId.has(frame.id))) throw new CanvasError(422)
  doc.transact(() => {
    for (const { theme, id, x, y, w, h, cols, cellW, cellH } of frames) {
      const frame = { type: 'frame', x, y, w, h, text: theme.label }
      createObject(doc, id, frame)
      receipt.frames.push({ id, version: sourceVersion([{ ...frame, id }]) })
      theme.note_ids.forEach((noteId, i) => {
        const after = { x: x + gap + (i % cols) * cellW, y: y + 64 + Math.floor(i / cols) * cellH, frameId: id }
        receipt.notes.push({ id: noteId, before: point(noteIndex.get(noteId)!), after })
        move(doc, noteId, after)
      })
    }
  })
  await client.query('UPDATE ai_jobs SET application = $2 WHERE id = $1', [id, receipt])
  return { applied: true, undone: false }
}
