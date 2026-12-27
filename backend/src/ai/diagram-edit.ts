import { Graph, layout } from '@dagrejs/dagre'
import { isDeepStrictEqual } from 'node:util'
import type { PoolClient } from 'pg'
import type * as Y from 'yjs'
import { CanvasError, createObject, objectsOf, project } from '../boards/canvas-model.ts'
import { textVersion, type Projected } from './contracts.ts'
import { validateDiagram, type Diagram } from './diagram-contract.ts'
import { briefSections, type Brief, type Claim, type Action } from './brief-contract.ts'

type Box = { x: number; y: number; w: number; h: number }
type Receipt = { items: Projected[] }
export type DiagramAction = 'apply' | 'undo' | 'redo'
const gap = 72
const world = 1e7
const boxOf = (item: Projected): Box => ({ x: Number(item.x), y: Number(item.y), w: Number(item.w), h: Number(item.h) })
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function boardObstacles(items: Projected[]): Box[] {
  const boxes = new Map(items.filter(item => item.type !== 'connector').map(item => [item.id, boxOf(item)]))
  const points = (end: unknown) => {
    const e = end as { kind: string; targetId: string; x: number; y: number; anchor: { u: number; v: number } }
    if (e.kind === 'free') return { x: e.x, y: e.y }
    const box = boxes.get(e.targetId)
    return box ? { x: box.x + box.w * e.anchor.u, y: box.y + box.h * e.anchor.v } : { x: 0, y: 0 }
  }
  return [...boxes.values(), ...items.filter(item => item.type === 'connector').map(item => {
    const a = points(item.start), b = points(item.end)
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(1, Math.abs(a.x - b.x)), h: Math.max(1, Math.abs(a.y - b.y)) }
  })]
}

function place(w: number, h: number, obstacles: Box[]) {
  const left = obstacles.reduce((n, b) => Math.min(n, b.x), 0)
  const right = obstacles.reduce((n, b) => Math.max(n, b.x + b.w), 0)
  const top = obstacles.reduce((n, b) => Math.min(n, b.y), 0)
  const bottom = obstacles.reduce((n, b) => Math.max(n, b.y + b.h), 0)
  const anchor = [[0, 0], [right + gap, 0], [0, bottom + gap], [left - gap - w, 0], [0, top - gap - h]]
    .find(([x, y]) => x >= -world && y >= -world && x + w <= world && y + h <= world
      && obstacles.every(b => !overlaps({ x, y, w, h }, b)))
  if (!anchor) throw new CanvasError(422)
  return anchor
}

function anchors(from: Box, to: Box) {
  const dx = to.x + to.w / 2 - from.x - from.w / 2
  const dy = to.y + to.h / 2 - from.y - from.h / 2
  if (Math.abs(dx) >= Math.abs(dy)) return [{ u: dx >= 0 ? 1 : 0, v: .5 }, { u: dx >= 0 ? 0 : 1, v: .5 }]
  return [{ u: .5, v: dy >= 0 ? 1 : 0 }, { u: .5, v: dy >= 0 ? 0 : 1 }]
}

export function layoutDiagram(diagram: Diagram, jobId: string, existing: Projected[]): Projected[] {
  const graph = new Graph()
  graph.setGraph({ rankdir: 'LR', nodesep: 54, ranksep: 180, marginx: 52, marginy: 52 })
  graph.setDefaultEdgeLabel(() => ({}))
  // Internal keys are indexed, not model-controlled graph library keys.
  const keys = new Map(diagram.nodes.map((node, i) => [node.id, `n${i}`]))
  const frameId = `ai-diagram-${jobId}`
  for (const node of diagram.nodes) graph.setNode(keys.get(node.id)!, { width: 240, height: 112 })
  for (const edge of diagram.edges) graph.setEdge(keys.get(edge.from)!, keys.get(edge.to)!)
  layout(graph)
  const w = Math.max(320, Math.ceil(graph.graph().width ?? 0))
  const h = Math.ceil(graph.graph().height ?? 0) + 42
  const [x, y] = place(w, h, boardObstacles(existing))
  const nodes = new Map(diagram.nodes.map(node => {
    const key = keys.get(node.id)!
    const bounds = graph.node(key)!
    return [node.id, {
      id: `${frameId}-${key}`, type: node.shape, text: node.label, frameId,
      x: Math.round(x + bounds.x! - 120), y: Math.round(y + bounds.y! - 56 + 42),
      w: 240, h: 112, fill: node.shape === 'sticky' ? '#f6e8b6' : '#e8e5fb',
    }]
  }))
  return [
    { id: frameId, type: 'frame', text: diagram.title, x, y, w, h },
    ...nodes.values(),
    ...diagram.edges.map((edge, i) => {
      const from = nodes.get(edge.from)!, to = nodes.get(edge.to)!
      const [start, end] = anchors(from, to)
      return { id: `${frameId}-e${i}`, type: 'connector', text: edge.label, arrowHead: 'end', routing: 'elbow', frameId,
        start: { kind: 'bound', targetId: from.id, anchor: start },
        end: { kind: 'bound', targetId: to.id, anchor: end } }
    }),
  ]
}

function references(item: Projected, ids: Set<string>) {
  return ids.has(String(item.frameId)) || [item.start, item.end].some(value =>
    value && typeof value === 'object' && 'targetId' in value && ids.has(String(value.targetId)))
}

const sectionTitles = ['Executive summary', 'Discussion themes', 'Recorded decisions', 'Open questions', 'Action items']
const actionDetails = (row: Claim | Action) => 'owner' in row
  ? [row.owner && `Owner: ${row.owner}`, row.deadline && `Deadline: ${row.deadline}`].filter(Boolean).join(' · ') : ''

function layoutBrief(brief: Brief, id: string, all: Projected[]): Projected[] {
  const frameId = `ai-brief-${id}`
  const width = 600, padding = 32
  let y = 60
  const cards = briefSections.flatMap((section, i) => {
    const entries = brief[section].length ? brief[section] : [{ text: 'None recorded in the reviewed content.', evidence: [] }]
    return entries.map((row, j) => {
      const details = actionDetails(row)
      const citations = row.evidence.map(({ object_id, quote }) => `Source ${object_id}: “${quote}”`)
      const text = [
        `${sectionTitles[i]}${entries.length > 1 ? ` ${j + 1}` : ''}`, row.text,
        ...(details ? [details] : []), ...citations,
      ].join('\n')
      const h = Math.max(96, text.split('\n').reduce((lines, line) => lines + Math.ceil(line.length / 30), 0) * 24 + 32)
      const card = { id: `${frameId}-${i}-${j}`, type: 'rect', frameId, x: padding, y, w: width, h,
        text, fill: '#eee8fb', fontSize: 16, textAlign: 'left' }
      y += h + 16
      return card
    })
  })
  const w = width + padding * 2, h = y + 16
  const [x0, y0] = place(w, h, boardObstacles(all))
  return [{ id: frameId, type: 'frame', text: 'AI meeting brief', x: x0, y: y0, w, h },
    ...cards.map(card => ({ ...card, x: card.x + x0, y: card.y + y0 }))]
}

export class BriefStale extends CanvasError {
  constructor() { super(409) }
}

export async function generatedEdit(client: PoolClient, doc: Y.Doc, board: string, actor: string, id: string,
  action: DiagramAction, expected: number, kind: 'diagram' | 'summary') {
  const { rows: [job] } = await client.query<{
    status: string; result: unknown; application: Receipt | null; undone_at: Date | null; edit_revision: number; source_version: string | null
  }>(`
    SELECT status, result, application, undone_at, edit_revision, source_version
    FROM ai_jobs WHERE id=$1 AND board_id=$2 AND requester_id=$3 AND kind=$4 FOR UPDATE
  `, [id, board, actor, kind])
  if (!job) throw new CanvasError(404)
  const current = job.edit_revision
  const state = { applied: Boolean(job.application), undone: Boolean(job.undone_at), edit_revision: current }
  if (job.status !== 'completed') throw new CanvasError(409)
  // Only the immediately preceding transition can be acknowledged as a retry.
  if (expected === current - 1 && (
    (action === 'apply' && current === 1) || (action === 'undo' && state.undone) ||
    (action === 'redo' && current > 1 && !state.undone)
  )) return state
  if (expected !== current || (action === 'apply' ? state.applied
    : !state.applied || state.undone !== (action === 'redo'))) throw new CanvasError(409)
  const all: Projected[] = project(doc)
  const byId = new Map(all.map(item => [item.id, item]))
  let items: Projected[]
  if (action === 'apply') {
    if (kind === 'diagram') {
      const graph = validateDiagram(job.result)
      if (!graph) throw new CanvasError(409)
      items = layoutDiagram(graph, id, all)
    } else {
      // These receipts are generated only after validation against the job's original excerpts.
      if (!job.source_version) throw new CanvasError(409)
      const versions = Object.entries(JSON.parse(job.source_version) as Record<string, string>)
      if (!versions.length || versions.some(([id, hash]) => {
        const source = byId.get(id)
        return !source || textVersion(source.text) !== hash
      })) throw new BriefStale()
      items = layoutBrief(job.result as Brief, id, all)
    }
  } else {
    items = job.application!.items
  }
  const ids = new Set(items.map(item => item.id))
  if (action === 'undo') {
    if (all.some(item => !ids.has(item.id) && references(item, ids)) || items.some(item => {
      const actual = byId.get(item.id)
      return !actual || !isDeepStrictEqual(actual, item)
    })) throw new CanvasError(409)
    doc.transact(() => { for (const item of items) objectsOf(doc).delete(item.id) })
  } else {
    if (items.some(item => byId.has(item.id)) || all.some(item => references(item, ids))) throw new CanvasError(409)
    if (all.length + items.length > 10_000 || (action === 'redo' &&
      boardObstacles(all).some(box => overlaps(box, boxOf(items[0]))))) throw new CanvasError(422)
    doc.transact(() => { for (const { id, ...item } of items) createObject(doc, id, item) })
  }
  await client.query(`
    UPDATE ai_jobs SET application = $2, undone_at = CASE WHEN $3 THEN clock_timestamp() ELSE NULL END,
      edit_revision = edit_revision + 1 WHERE id=$1
  `, [id, { items }, action === 'undo'])
  return { applied: true, undone: action === 'undo', edit_revision: current + 1 }
}
