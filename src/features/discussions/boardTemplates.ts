import type { BoxObject, CanvasObject, ConnectorObject, ConnectorRouting, ShapeKind } from '../board/model'
import type { WorldPoint } from '../board/geometry'
import { isShapeKind, makeBox } from '../board/shapes'

/** A titled area with one or more starter notes; several prompts stack as separate stickies. */
type Column = readonly [title: string, prompt: string | readonly string[], fill?: string]

export type TemplateCategory = 'Meetings' | 'Planning' | 'Strategy' | 'Research' | 'Diagrams'
export const TEMPLATE_CATEGORIES: readonly TemplateCategory[] = ['Meetings', 'Planning', 'Strategy', 'Research', 'Diagrams']

export interface BoardTemplate {
  id: string
  name: string
  category: TemplateCategory
  description: string
  build: (center: WorldPoint) => CanvasObject[]
}

const GREEN = '#d8e6d6', BLUE = '#d2e5ef', RED = '#f2d1c9', LILAC = '#ddd8f2', ORANGE = '#fbd3a6', YELLOW = '#f6e8b6', GREY = '#e4e1dc', WHITE = '#fffefa'
const NOTE_GAP = 16

/** Frame at the given bounds holding its prompts as stickies that fill the frame width. */
function area([label, prompt, fill]: Column, x: number, y: number, w: number, h: number, noteHeight = 120): CanvasObject[] {
  const frame = makeBox('frame', { x, y }, label, { w, h })
  if (frame?.type !== 'frame') return []
  const prompts = typeof prompt === 'string' ? [prompt] : prompt
  const notes = prompts.flatMap((text, index) => {
    const note = makeBox('sticky', { x: x + 24, y: y + 58 + index * (noteHeight + NOTE_GAP) }, text, { w: w - 48, h: noteHeight })
    return note?.type === 'sticky' ? [{ ...note, frameId: frame.id, ...(fill ? { fill } : {}) }] : []
  })
  return [frame, ...notes]
}

const fitHeight = (items: readonly Column[], height: number, noteHeight = 120) =>
  Math.max(height, ...items.map(([, prompt]) => 58 + (typeof prompt === 'string' ? 1 : prompt.length) * (noteHeight + NOTE_GAP) + 12))

function columns(items: readonly Column[], center: WorldPoint, width = 332, height = 324): CanvasObject[] {
  const step = width + 20
  const h = fitHeight(items, height)
  return items.flatMap((item, index) =>
    area(item, center.x - items.length * step / 2 + index * step, center.y - h / 2, width, h))
}

function quadrants(items: readonly Column[], center: WorldPoint): CanvasObject[] {
  const w = 420, gap = 20
  const h = fitHeight(items, 320)
  return items.flatMap((item, index) => area(item,
    center.x - w - gap / 2 + (index % 2) * (w + gap), center.y - h - gap / 2 + Math.floor(index / 2) * (h + gap), w, h))
}

/** Cells on a unit grid: [column, row, column span, row span]. */
type Cell = readonly [item: Column, col: number, row: number, colSpan?: number, rowSpan?: number]

function grid(cells: readonly Cell[], center: WorldPoint, cellW = 300, cellH = 230, noteHeight = 100): CanvasObject[] {
  const gap = 16
  const cols = Math.max(...cells.map(([, col, , span = 1]) => col + span))
  const rows = Math.max(...cells.map(([, , row, , span = 1]) => row + span))
  const left = center.x - (cols * cellW + (cols - 1) * gap) / 2
  const top = center.y - (rows * cellH + (rows - 1) * gap) / 2
  return cells.flatMap(([item, col, row, colSpan = 1, rowSpan = 1]) => area(item,
    left + col * (cellW + gap), top + row * (cellH + gap),
    colSpan * cellW + (colSpan - 1) * gap, rowSpan * cellH + (rowSpan - 1) * gap, noteHeight))
}

type Node = readonly [shape: 'sticky' | 'ellipse' | ShapeKind, text: string, dx: number, dy: number, fill?: string, w?: number, h?: number]
type Edge = readonly [from: number, to: number, arrow?: boolean, label?: string]

/** `tree` always leaves a parent from its bottom edge, so siblings fan out below it. */
function diagram(nodes: readonly Node[], edges: readonly Edge[], center: WorldPoint, routing: ConnectorRouting = 'elbow', tree = false): CanvasObject[] {
  const boxes = nodes.flatMap(([shape, text, dx, dy, fill, w, h]): BoxObject[] => {
    const point = { x: center.x + dx, y: center.y + dy }
    const box = shape === 'sticky' ? makeBox('sticky', point, text, { w: w ?? 200, h: h ?? 120 })
      : makeBox(isShapeKind(shape) ? 'rectangle' : shape, point, text, { w: w ?? 200, h: h ?? 96, ...(isShapeKind(shape) ? { shape } : {}) })
    if (!box || box.type === 'text' || box.type === 'frame') return []
    return [{ ...box, textAlign: 'center' as const, ...(fill ? { fill } : {}) }]
  })
  const lines = edges.flatMap(([from, to, arrow = true, label = '']): ConnectorObject[] => {
    const a = boxes[from], b = boxes[to]
    if (!a || !b) return []
    const horizontal = !tree && Math.abs(b.x + b.w / 2 - (a.x + a.w / 2)) > Math.abs(b.y + b.h / 2 - (a.y + a.h / 2))
    const forward = horizontal ? b.x > a.x : b.y > a.y
    const anchor = (start: boolean) => horizontal
      ? { u: start === forward ? 1 : 0, v: 0.5 }
      : { u: 0.5, v: start === forward ? 1 : 0 }
    return [{
      id: crypto.randomUUID(), type: 'connector', text: label, stroke: '#5953c8', strokeWidth: 2, arrowHead: arrow ? 'end' : 'none', routing,
      start: { kind: 'bound', targetId: a.id, anchor: anchor(true) },
      end: { kind: 'bound', targetId: b.id, anchor: anchor(false) },
    }]
  })
  return [...boxes, ...lines]
}

/** Puts every box that sits fully inside a frame into that frame, so frames move their contents. */
function adopt(objects: CanvasObject[]): CanvasObject[] {
  const frames = objects.filter(item => item.type === 'frame')
  return objects.map(item => {
    if (item.type === 'connector' || item.type === 'frame' || item.frameId) return item
    const frame = frames.find(f => item.x >= f.x && item.y >= f.y && item.x + item.w <= f.x + f.w && item.y + item.h <= f.y + f.h)
    return frame ? { ...item, frameId: frame.id } : item
  })
}

function lanes(titles: readonly string[], center: WorldPoint, width: number, height = 200): CanvasObject[] {
  return titles.flatMap((title, index) => {
    const frame = makeBox('frame', { x: center.x - width / 2, y: center.y - titles.length * height / 2 + index * height }, title, { w: width, h: height })
    return frame ? [{ ...frame, fill: index % 2 ? '#fbfaf6' : WHITE }] : []
  })
}

export const TEMPLATES: readonly BoardTemplate[] = [
  // Meetings
  { id: 'retro', name: 'Retrospective', category: 'Meetings', description: 'Went well, hard, and one experiment to try.',
    build: center => columns([
      ['What went well?', 'Celebrate wins and what made them possible.'],
      ['What was hard?', 'Name obstacles without blame.'],
      ['What will we try?', 'Choose one experiment, an owner, and a date.'],
    ], center) },
  { id: 'start-stop-continue', name: 'Start, stop, continue', category: 'Meetings', description: 'A quick team retro with clear next steps.',
    build: center => columns([
      ['Start', ['What should we begin doing?', 'A habit worth trying'], GREEN],
      ['Stop', ['What is slowing us down?', 'A meeting we could drop'], RED],
      ['Continue', ['What is working well?', 'A practice to protect'], BLUE],
    ], center) },
  { id: 'four-ls', name: '4Ls retro', category: 'Meetings', description: 'Liked, learned, lacked, and longed for.',
    build: center => quadrants([
      ['Liked', 'Moments the team enjoyed.', GREEN],
      ['Learned', 'New skills or insights.', BLUE],
      ['Lacked', 'What was missing?', RED],
      ['Longed for', 'What would have made it better?', LILAC],
    ], center) },
  { id: 'standup', name: 'Daily stand-up', category: 'Meetings', description: 'Yesterday, today, and blockers for each person.',
    build: center => columns([
      ['Yesterday', 'What did you finish?', BLUE],
      ['Today', 'What will you focus on?', GREEN],
      ['Blockers', 'What is in your way?', RED],
    ], center) },
  { id: 'agenda', name: 'Meeting agenda', category: 'Meetings', description: 'Agenda, notes, decisions, and action items in one place.',
    build: center => columns([
      ['Agenda', ['1. Context · 5 min', '2. Discussion · 20 min', '3. Decide and assign · 5 min'], WHITE],
      ['Notes', ['Key points raised'], YELLOW],
      ['Decisions', ['Decision: what we agreed'], GREEN],
      ['Action items', ['Action: task · Owner: name · Deadline: date'], BLUE],
    ], center, 300) },
  { id: 'brainstorm', name: 'Brainstorm', category: 'Meetings', description: 'A central question with ideas branching out.',
    build: center => diagram([
      ['ellipse', 'How might we…?', -110, -60, LILAC, 220, 120],
      ['sticky', 'Idea', -480, -320], ['sticky', 'Idea', -100, -360], ['sticky', 'Idea', 280, -320],
      ['sticky', 'Idea', -480, 200], ['sticky', 'Idea', -100, 240], ['sticky', 'Idea', 280, 200],
    ], [[0, 1, false], [0, 2, false], [0, 3, false], [0, 4, false], [0, 5, false], [0, 6, false]], center, 'curved') },
  // Planning
  { id: 'kanban', name: 'Kanban board', category: 'Planning', description: 'Track work from backlog to done.',
    build: center => columns([
      ['Backlog', 'Ideas and requests waiting for a slot.', WHITE],
      ['To do', 'Ready to start next.'],
      ['In progress', 'Limit work in progress to keep flow.', BLUE],
      ['Done', 'Shipped and verified.', GREEN],
    ], center, 300, 460) },
  { id: 'roadmap', name: 'Now / Next / Later', category: 'Planning', description: 'A lightweight roadmap by time horizon.',
    build: center => columns([
      ['Now', 'Committed work for this cycle.', GREEN],
      ['Next', 'Shaped and likely soon.', BLUE],
      ['Later', 'Worth exploring when there is room.', LILAC],
    ], center, 332, 420) },
  { id: 'sprint', name: 'Sprint planning', category: 'Planning', description: 'Goal, committed stories, stretch work, and risks.',
    build: center => columns([
      ['Sprint goal', ['One sentence the whole team can repeat'], LILAC],
      ['Committed', ['Story · estimate', 'Story · estimate', 'Story · estimate'], WHITE],
      ['Stretch', ['Only if the committed work lands early'], YELLOW],
      ['Risks and dependencies', ['What could stop us?', 'Who do we need?'], RED],
    ], center, 300) },
  { id: 'timeline', name: 'Project timeline', category: 'Planning', description: 'Milestones in order with the work under each.',
    build: center => {
      const milestones = ['Kick-off', 'Design', 'Build', 'Test', 'Launch']
      const fills = [GREEN, BLUE, LILAC, ORANGE, RED]
      const nodes: Node[] = milestones.flatMap((name, i): Node[] => [
        ['pill', name, -650 + i * 270, -150, fills[i], 200, 64],
        ['sticky', 'Deliverable · owner · date', -650 + i * 270, -40, YELLOW, 200, 110],
      ])
      const edges: Edge[] = milestones.slice(1).map((_, i) => [i * 2, i * 2 + 2] as const)
      return diagram(nodes, edges, center)
    } },
  { id: 'eisenhower', name: 'Priority matrix', category: 'Planning', description: 'Urgent vs important: do, schedule, delegate, drop.',
    build: center => quadrants([
      ['Do first · urgent & important', 'Deadlines and crises.', RED],
      ['Schedule · important', 'Strategy, planning, growth.', GREEN],
      ['Delegate · urgent', 'Interruptions someone else can own.', BLUE],
      ['Drop · neither', 'Busywork to stop doing.', GREY],
    ], center) },
  // Strategy
  { id: 'swot', name: 'SWOT analysis', category: 'Strategy', description: 'Strengths, weaknesses, opportunities, threats.',
    build: center => quadrants([
      ['Strengths', 'What do we do better than anyone?', GREEN],
      ['Weaknesses', 'Where do we fall short?', RED],
      ['Opportunities', 'What trends can we use?', BLUE],
      ['Threats', 'What could hurt us?', ORANGE],
    ], center) },
  { id: 'impact', name: 'Impact vs effort', category: 'Strategy', description: 'Find quick wins and big bets.',
    build: center => quadrants([
      ['Quick wins · high impact, low effort', 'Do these first.', GREEN],
      ['Big bets · high impact, high effort', 'Plan these carefully.', BLUE],
      ['Fill-ins · low impact, low effort', 'Do when there is slack.', YELLOW],
      ['Money pits · low impact, high effort', 'Avoid these.', RED],
    ], center) },
  { id: 'okr', name: 'OKRs', category: 'Strategy', description: 'One objective, measurable key results, and initiatives.',
    build: center => diagram([
      ['rounded', 'Objective: an ambitious, qualitative goal', -170, -300, LILAC, 340, 90],
      ['rounded', 'KR1: metric from X to Y', -560, -110, BLUE, 260], ['rounded', 'KR2: metric from X to Y', -130, -110, BLUE, 260],
      ['rounded', 'KR3: metric from X to Y', 300, -110, BLUE, 260],
      ['sticky', 'Initiative', -530, 60, YELLOW], ['sticky', 'Initiative', -100, 60, YELLOW], ['sticky', 'Initiative', 330, 60, YELLOW],
    ], [[0, 1], [0, 2], [0, 3], [1, 4], [2, 5], [3, 6]], center, 'elbow', true) },
  { id: 'lean-canvas', name: 'Lean canvas', category: 'Strategy', description: 'Problem, solution, value, customers, and economics on one page.',
    build: center => grid([
      [['Problem', ['Top 3 problems'], RED], 0, 0, 1, 2],
      [['Solution', ['Top 3 features'], GREEN], 1, 0],
      [['Key metrics', ['What you will measure'], BLUE], 1, 1],
      [['Unique value', ['Why you are different and worth attention'], LILAC], 2, 0, 1, 2],
      [['Unfair advantage', ['What cannot be easily copied'], ORANGE], 3, 0],
      [['Channels', ['Path to customers'], BLUE], 3, 1],
      [['Customer segments', ['Target customers and early adopters'], YELLOW], 4, 0, 1, 2],
      [['Cost structure', ['Fixed and variable costs'], GREY], 0, 2, 2.5],
      [['Revenue streams', ['Pricing and revenue model'], GREEN], 2.5, 2, 2.5],
    ], center, 260, 220, 96) },
  { id: 'pros-cons', name: 'Decision: pros and cons', category: 'Strategy', description: 'Weigh an option and record the call.',
    build: center => columns([
      ['Option', ['Describe the option being considered'], LILAC],
      ['Pros', ['Benefit', 'Benefit'], GREEN],
      ['Cons', ['Cost or risk', 'Cost or risk'], RED],
      ['Decision', ['Decision: what we chose and why'], BLUE],
    ], center, 300) },
  // Research
  { id: 'journey', name: 'User journey', category: 'Research', description: 'Stages a user moves through, with their needs.',
    build: center => columns([
      ['Discover', 'What prompts this user to look for a solution?'],
      ['Decide', 'What information and confidence do they need?'],
      ['Use', 'What helps or blocks them while they try it?'],
      ['Return', 'What would make the user come back?'],
    ], center) },
  { id: 'empathy', name: 'Empathy map', category: 'Research', description: 'What a user says, thinks, does, and feels.',
    build: center => quadrants([
      ['Says', 'Direct quotes from interviews.', BLUE],
      ['Thinks', 'What occupies their mind?', LILAC],
      ['Does', 'Actions and behaviours you observed.', GREEN],
      ['Feels', 'Worries, hopes, frustrations.', RED],
    ], center) },
  { id: 'persona', name: 'User persona', category: 'Research', description: 'Who the user is, their goals, pains, and habits.',
    build: center => grid([
      [['Who they are', ['Name, role, context', '“A quote that sums them up”'], LILAC], 0, 0, 1, 2],
      [['Goals', ['What they want to achieve'], GREEN], 1, 0],
      [['Frustrations', ['What gets in their way'], RED], 2, 0],
      [['Behaviours', ['Tools and habits today'], BLUE], 1, 1],
      [['How we help', ['Where our product fits'], YELLOW], 2, 1],
    ], center, 320, 230, 110) },
  { id: 'affinity', name: 'Affinity map', category: 'Research', description: 'Group research notes into themes.',
    build: center => columns([
      ['Theme A', ['Observation', 'Observation', 'Observation'], YELLOW],
      ['Theme B', ['Observation', 'Observation', 'Observation'], BLUE],
      ['Theme C', ['Observation', 'Observation'], GREEN],
      ['Unsorted', ['Drop new notes here'], WHITE],
    ], center, 280) },
  // Diagrams
  { id: 'flowchart', name: 'Flowchart', category: 'Diagrams', description: 'Start, steps, a decision, and an end.',
    build: center => diagram([
      ['pill', 'Start', -640, -36, GREEN, 180, 72], ['rounded', 'Step', -380, -48], ['diamond', 'Decision?', -100, -70, YELLOW, 200, 140],
      ['rounded', 'Yes path', 200, -240], ['rounded', 'No path', 200, 144], ['pill', 'End', 500, -36, RED, 180, 72],
    ], [[0, 1], [1, 2], [2, 3, true, 'Yes'], [2, 4, true, 'No'], [3, 5], [4, 5]], center) },
  { id: 'swimlane', name: 'Swimlane process', category: 'Diagrams', description: 'Who does what, step by step, across teams.',
    build: center => adopt([
      ...lanes(['Customer', 'Support', 'Engineering'], center, 1240),
      ...diagram([
        ['pill', 'Reports issue', -440, -260, GREEN, 180, 64], ['rounded', 'Triage ticket', -200, -60, BLUE, 180, 80],
        ['diamond', 'Known fix?', 50, -78, YELLOW, 170, 116], ['rounded', 'Investigate', 300, 140, LILAC, 180, 80],
        ['rounded', 'Ship fix', 300, -60, BLUE, 180, 80], ['pill', 'Confirms fixed', 300, -260, GREEN, 180, 64],
      ], [[0, 1], [1, 2], [2, 4, true, 'Yes'], [2, 3, true, 'No'], [3, 4], [4, 5]], { x: center.x - 100, y: center.y }),
    ]) },
  { id: 'architecture', name: 'System design', category: 'Diagrams', description: 'Client, API, workers, and data stores.',
    build: center => diagram([
      ['rounded', 'Web client', -560, -48, BLUE], ['hexagon', 'API gateway', -260, -48],
      ['rectangle', 'Service', 40, -200], ['parallelogram', 'Worker queue', 40, 104],
      ['cylinder', 'Database', 340, -200, LILAC], ['cylinder', 'Cache', 340, 104, ORANGE],
    ], [[0, 1], [1, 2], [1, 3], [2, 4], [2, 5], [3, 4]], center) },
  { id: 'mindmap', name: 'Mind map', category: 'Diagrams', description: 'A central topic with branches and sub-ideas.',
    build: center => diagram([
      ['ellipse', 'Central topic', -110, -50, LILAC, 220, 100],
      ['rounded', 'Branch', -460, -250, BLUE, 180, 64], ['rounded', 'Branch', 300, -250, GREEN, 180, 64],
      ['rounded', 'Branch', -460, 190, ORANGE, 180, 64], ['rounded', 'Branch', 300, 190, RED, 180, 64],
      ['sticky', 'Sub-idea', -760, -330, YELLOW, 170, 90], ['sticky', 'Sub-idea', -760, -160, YELLOW, 170, 90],
      ['sticky', 'Sub-idea', 590, -330, YELLOW, 170, 90], ['sticky', 'Sub-idea', 590, -160, YELLOW, 170, 90],
      ['sticky', 'Sub-idea', -760, 110, YELLOW, 170, 90], ['sticky', 'Sub-idea', 590, 280, YELLOW, 170, 90],
    ], [[0, 1, false], [0, 2, false], [0, 3, false], [0, 4, false], [1, 5, false], [1, 6, false], [2, 7, false], [2, 8, false],
      [3, 9, false], [4, 10, false]], center, 'curved') },
  { id: 'orgchart', name: 'Org chart', category: 'Diagrams', description: 'Teams and reporting lines.',
    build: center => diagram([
      ['rounded', 'Lead · name', -100, -260, LILAC],
      ['rounded', 'Team A lead', -460, -60, BLUE], ['rounded', 'Team B lead', -100, -60, BLUE], ['rounded', 'Team C lead', 260, -60, BLUE],
      ['rounded', 'Member', -460, 140, WHITE], ['rounded', 'Member', -100, 140, WHITE], ['rounded', 'Member', 260, 140, WHITE],
    ], [[0, 1, false], [0, 2, false], [0, 3, false], [1, 4, false], [2, 5, false], [3, 6, false]], center, 'elbow', true) },
]

export function makeTemplate(kind: string, center: WorldPoint): CanvasObject[] {
  return TEMPLATES.find(item => item.id === kind)?.build(center) ?? []
}
