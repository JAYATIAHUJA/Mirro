import type { BoxObject, CanvasObject, ConnectorObject, ShapeKind } from '../board/model'
import type { WorldPoint } from '../board/geometry'
import { isShapeKind, makeBox } from '../board/shapes'

type Column = readonly [title: string, prompt: string, fill?: string]

export type TemplateCategory = 'Meetings' | 'Planning' | 'Strategy' | 'Research' | 'Diagrams'
export const TEMPLATE_CATEGORIES: readonly TemplateCategory[] = ['Meetings', 'Planning', 'Strategy', 'Research', 'Diagrams']

export interface BoardTemplate {
  id: string
  name: string
  category: TemplateCategory
  description: string
  build: (center: WorldPoint) => CanvasObject[]
}

function columns(items: readonly Column[], center: WorldPoint, width = 332, height = 324): CanvasObject[] {
  const step = width + 20
  return items.flatMap(([label, prompt, fill], index) => {
    const x = center.x - items.length * step / 2 + index * step
    const y = center.y - height / 2
    const frame = makeBox('frame', { x, y }, label)
    const note = makeBox('sticky', { x: x + 34, y: y + 65 }, prompt)
    if (frame?.type !== 'frame' || note?.type !== 'sticky') return []
    return [{ ...frame, w: width, h: height }, { ...note, frameId: frame.id, ...(fill ? { fill } : {}) }]
  })
}

function quadrants(items: readonly Column[], center: WorldPoint): CanvasObject[] {
  const w = 420, h = 320, gap = 20
  return items.flatMap(([label, prompt, fill], index) => {
    const x = center.x - w - gap / 2 + (index % 2) * (w + gap)
    const y = center.y - h - gap / 2 + Math.floor(index / 2) * (h + gap)
    const frame = makeBox('frame', { x, y }, label)
    const note = makeBox('sticky', { x: x + 34, y: y + 65 }, prompt)
    if (frame?.type !== 'frame' || note?.type !== 'sticky') return []
    return [{ ...frame, w, h }, { ...note, frameId: frame.id, ...(fill ? { fill } : {}) }]
  })
}

type Node = readonly [shape: 'sticky' | 'ellipse' | ShapeKind, text: string, dx: number, dy: number, fill?: string]

function diagram(nodes: readonly Node[], edges: readonly (readonly [number, number, boolean?])[], center: WorldPoint): CanvasObject[] {
  const boxes = nodes.flatMap(([shape, text, dx, dy, fill]): BoxObject[] => {
    const point = { x: center.x + dx, y: center.y + dy }
    const box = shape === 'sticky' ? makeBox('sticky', point, text)
      : makeBox(isShapeKind(shape) ? 'rectangle' : shape, point, text, { w: 200, h: 96, ...(isShapeKind(shape) ? { shape } : {}) })
    if (!box || box.type === 'text' || box.type === 'frame') return []
    return [{ ...box, textAlign: 'center' as const, ...(fill ? { fill } : {}) }]
  })
  const lines = edges.flatMap(([from, to, arrow = true]): ConnectorObject[] => {
    const a = boxes[from], b = boxes[to]
    if (!a || !b) return []
    const horizontal = Math.abs(b.x + b.w / 2 - (a.x + a.w / 2)) > Math.abs(b.y + b.h / 2 - (a.y + a.h / 2))
    const forward = horizontal ? b.x > a.x : b.y > a.y
    const anchor = (start: boolean) => horizontal
      ? { u: start === forward ? 1 : 0, v: 0.5 }
      : { u: 0.5, v: start === forward ? 1 : 0 }
    return [{
      id: crypto.randomUUID(), type: 'connector', text: '', stroke: '#5953c8', strokeWidth: 2, arrowHead: arrow ? 'end' : 'none',
      start: { kind: 'bound', targetId: a.id, anchor: anchor(true) },
      end: { kind: 'bound', targetId: b.id, anchor: anchor(false) },
    }]
  })
  return [...boxes, ...lines]
}

export const TEMPLATES: readonly BoardTemplate[] = [
  { id: 'retro', name: 'Retrospective', category: 'Meetings', description: 'Went well, hard, and one experiment to try.',
    build: center => columns([
      ['What went well?', 'Celebrate wins and what made them possible.'],
      ['What was hard?', 'Name obstacles without blame.'],
      ['What will we try?', 'Choose one experiment, an owner, and a date.'],
    ], center) },
  { id: 'standup', name: 'Daily stand-up', category: 'Meetings', description: 'Yesterday, today, and blockers for each person.',
    build: center => columns([
      ['Yesterday', 'What did you finish?', '#d2e5ef'],
      ['Today', 'What will you focus on?', '#d8e6d6'],
      ['Blockers', 'What is in your way?', '#f2d1c9'],
    ], center) },
  { id: 'brainstorm', name: 'Brainstorm', category: 'Meetings', description: 'A central question with ideas branching out.',
    build: center => diagram([
      ['ellipse', 'How might we…?', -100, -48, '#ddd8f2'],
      ['sticky', 'Idea', -460, -300], ['sticky', 'Idea', -110, -330], ['sticky', 'Idea', 240, -300],
      ['sticky', 'Idea', -460, 140], ['sticky', 'Idea', -110, 170], ['sticky', 'Idea', 240, 140],
    ], [[0, 1, false], [0, 2, false], [0, 3, false], [0, 4, false], [0, 5, false], [0, 6, false]], center) },
  { id: 'kanban', name: 'Kanban board', category: 'Planning', description: 'Track work from backlog to done.',
    build: center => columns([
      ['Backlog', 'Ideas and requests waiting for a slot.', '#fffefa'],
      ['To do', 'Ready to start next.'],
      ['In progress', 'Limit work in progress to keep flow.', '#d2e5ef'],
      ['Done', 'Shipped and verified.', '#d8e6d6'],
    ], center, 300, 460) },
  { id: 'roadmap', name: 'Now / Next / Later', category: 'Planning', description: 'A lightweight roadmap by time horizon.',
    build: center => columns([
      ['Now', 'Committed work for this cycle.', '#d8e6d6'],
      ['Next', 'Shaped and likely soon.', '#d2e5ef'],
      ['Later', 'Worth exploring when there is room.', '#ddd8f2'],
    ], center, 332, 420) },
  { id: 'eisenhower', name: 'Priority matrix', category: 'Planning', description: 'Urgent vs important: do, schedule, delegate, drop.',
    build: center => quadrants([
      ['Do first · urgent & important', 'Deadlines and crises.', '#f2d1c9'],
      ['Schedule · important', 'Strategy, planning, growth.', '#d8e6d6'],
      ['Delegate · urgent', 'Interruptions someone else can own.', '#d2e5ef'],
      ['Drop · neither', 'Busywork to stop doing.', '#e4e1dc'],
    ], center) },
  { id: 'swot', name: 'SWOT analysis', category: 'Strategy', description: 'Strengths, weaknesses, opportunities, threats.',
    build: center => quadrants([
      ['Strengths', 'What do we do better than anyone?', '#d8e6d6'],
      ['Weaknesses', 'Where do we fall short?', '#f2d1c9'],
      ['Opportunities', 'What trends can we use?', '#d2e5ef'],
      ['Threats', 'What could hurt us?', '#fbd3a6'],
    ], center) },
  { id: 'impact', name: 'Impact vs effort', category: 'Strategy', description: 'Find quick wins and big bets.',
    build: center => quadrants([
      ['Quick wins · high impact, low effort', 'Do these first.', '#d8e6d6'],
      ['Big bets · high impact, high effort', 'Plan these carefully.', '#d2e5ef'],
      ['Fill-ins · low impact, low effort', 'Do when there is slack.', '#f6e8b6'],
      ['Money pits · low impact, high effort', 'Avoid these.', '#f2d1c9'],
    ], center) },
  { id: 'journey', name: 'User journey', category: 'Research', description: 'Stages a user moves through, with their needs.',
    build: center => columns([
      ['Discover', 'What prompts this user to look for a solution?'],
      ['Decide', 'What information and confidence do they need?'],
      ['Use', 'What helps or blocks them while they try it?'],
      ['Return', 'What would make the user come back?'],
    ], center) },
  { id: 'empathy', name: 'Empathy map', category: 'Research', description: 'What a user says, thinks, does, and feels.',
    build: center => quadrants([
      ['Says', 'Direct quotes from interviews.', '#d2e5ef'],
      ['Thinks', 'What occupies their mind?', '#ddd8f2'],
      ['Does', 'Actions and behaviours you observed.', '#d8e6d6'],
      ['Feels', 'Worries, hopes, frustrations.', '#f2d1c9'],
    ], center) },
  { id: 'flowchart', name: 'Flowchart', category: 'Diagrams', description: 'Start, steps, a decision, and an end.',
    build: center => diagram([
      ['pill', 'Start', -620, -48, '#d8e6d6'], ['rounded', 'Step', -340, -48], ['diamond', 'Decision?', -60, -48, '#f6e8b6'],
      ['rounded', 'Yes path', 220, -200], ['rounded', 'No path', 220, 104], ['pill', 'End', 500, -48, '#f2d1c9'],
    ], [[0, 1], [1, 2], [2, 3], [2, 4], [3, 5], [4, 5]], center) },
  { id: 'architecture', name: 'System design', category: 'Diagrams', description: 'Client, API, workers, and data stores.',
    build: center => diagram([
      ['rounded', 'Web client', -560, -48, '#d2e5ef'], ['hexagon', 'API gateway', -260, -48],
      ['rectangle', 'Service', 40, -200], ['parallelogram', 'Worker queue', 40, 104],
      ['cylinder', 'Database', 340, -200, '#ddd8f2'], ['cylinder', 'Cache', 340, 104, '#fbd3a6'],
    ], [[0, 1], [1, 2], [1, 3], [2, 4], [2, 5], [3, 4]], center) },
]

export function makeTemplate(kind: string, center: WorldPoint): CanvasObject[] {
  return TEMPLATES.find(item => item.id === kind)?.build(center) ?? []
}
