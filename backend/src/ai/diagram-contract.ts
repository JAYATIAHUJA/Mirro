import { object, text } from './contracts.ts'

const shapes = ['rect', 'ellipse', 'sticky'] as const
type Shape = typeof shapes[number]
const maxNodes = 18
const maxEdges = 36
const idPattern = '^[a-zA-Z][a-zA-Z0-9_-]{0,23}$'
const idRegex = new RegExp(idPattern)
const graphId = { type: 'string', pattern: idPattern }
export const diagramSchema = object({
  title: text(64),
  nodes: { type: 'array', minItems: 1, maxItems: maxNodes, items: object({
    id: graphId, label: text(72), shape: { enum: shapes },
  }) },
  edges: { type: 'array', maxItems: maxEdges, items: object({
    from: graphId, to: graphId, label: { type: 'string', maxLength: 48 },
  }) },
})

export type Diagram = {
  title: string
  nodes: { id: string; label: string; shape: Shape }[]
  edges: { from: string; to: string; label: string }[]
}
function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}
function label(value: unknown, limit: number, empty = false): value is string {
  return typeof value === 'string' && value.length <= limit && (empty || !!value.trim())
    && !/[\p{Cc}\p{Cf}<>]/u.test(value)
}
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

export function validateDiagram(value: unknown): Diagram | null {
  if (!record(value, ['title', 'nodes', 'edges']) || !label(value.title, 64)
    || !Array.isArray(value.nodes) || !value.nodes.length || value.nodes.length > maxNodes
    || !Array.isArray(value.edges) || value.edges.length > maxEdges) return null
  const ids = new Set<string>()
  const pairs = new Set<string>()
  const nodes: Diagram['nodes'] = [], edges: Diagram['edges'] = []
  for (const node of value.nodes) {
    if (!record(node, ['id', 'shape', 'label']) || typeof node.id !== 'string' || !idRegex.test(node.id)
      || ids.has(node.id) || !shapes.includes(node.shape as Shape) || !label(node.label, 72)) return null
    ids.add(node.id)
    nodes.push({ id: node.id, shape: node.shape as Shape, label: node.label.trim() })
  }
  for (const edge of value.edges) {
    if (!record(edge, ['from', 'to', 'label']) || typeof edge.from !== 'string' || typeof edge.to !== 'string'
      || edge.from === edge.to || !ids.has(edge.from) || !ids.has(edge.to) || !label(edge.label, 48, true)) return null
    const pair = `${edge.from}/${edge.to}`
    if (pairs.has(pair)) return null
    pairs.add(pair)
    edges.push({ from: edge.from, to: edge.to, label: edge.label.trim() })
  }
  return { title: value.title.trim(), nodes: nodes.sort((a, b) => compare(a.id, b.id)),
    edges: edges.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)) }
}
