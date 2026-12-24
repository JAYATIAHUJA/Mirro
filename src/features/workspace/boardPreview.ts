import { buildCanvasScene } from '../board/canvasScene'
import type { BoardState } from '../board/model'

export type PreviewShape =
  | { type: 'line'; x: number; y: number; x2: number; y2: number; stroke: string }
  | { type: 'frame' | 'sticky' | 'rectangle' | 'ellipse' | 'text'; x: number; y: number; w: number; h: number; fill: string; stroke: string }

export function createBoardPreview(board: BoardState): PreviewShape[] {
  if (board.objects.length === 0) return []
  const scene = buildCanvasScene(board.objects)
  const ordered = [...scene.frames, ...scene.content]
  const budget = 96
  // Sample across the board rather than retaining only the first cluster.
  const sample = (items: typeof ordered, limit: number) => items.length <= limit ? items
    : Array.from({ length: limit }, (_, i) => items[Math.round(i * (items.length - 1) / (limit - 1))]!)
  const shapes = ordered.length <= budget ? ordered : [...sample(scene.frames, 24), ...sample(scene.content, 72)]
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const object of shapes) {
    const bounds = object.type === 'connector' ? scene.lines.get(object.id)!.bounds : object
    left = Math.min(left, bounds.x)
    top = Math.min(top, bounds.y)
    right = Math.max(right, bounds.x + bounds.w)
    bottom = Math.max(bottom, bounds.y + bounds.h)
  }
  const scale = Math.min(1, 280 / Math.max(1, right - left), 122 / Math.max(1, bottom - top))
  const x = (value: number) => Math.round((160 + (value - left - (right - left) / 2) * scale) * 10) / 10
  const y = (value: number) => Math.round((78 + (value - top - (bottom - top) / 2) * scale) * 10) / 10
  return shapes.map((object) => {
    if (object.type === 'connector') {
      const { start, end } = scene.lines.get(object.id)!
      return { type: 'line', x: x(start.x), y: y(start.y), x2: x(end.x), y2: y(end.y), stroke: object.stroke }
    }
    return {
      type: object.type, x: x(object.x), y: y(object.y),
      w: Math.max(1, Math.round(object.w * scale)), h: Math.max(1, Math.round(object.h * scale)),
      fill: object.type === 'text' ? object.textColor : object.fill,
      stroke: object.type === 'text' ? object.textColor : object.stroke,
    }
  })
}
