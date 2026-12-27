import type { CanvasObject } from '../board/model'
import type { WorldPoint } from '../board/geometry'
import { makeBox } from './sharedDocument'

const templates = {
  retro: [
    ['What went well?', 'Celebrate wins and what made them possible.'],
    ['What was hard?', 'Name obstacles without blame.'],
    ['What will we try?', 'Choose one experiment, an owner, and a date.'],
  ],
  journey: [
    ['Discover', 'What prompts this user to look for a solution?'],
    ['Decide', 'What information and confidence do they need?'],
    ['Use', 'What helps or blocks them while they try it?'],
    ['Return', 'What would make the user come back?'],
  ],
} as const

export function makeTemplate(kind: keyof typeof templates, center: WorldPoint): CanvasObject[] {
  const columns = templates[kind]
  return columns.flatMap(([label, prompt], index) => {
    const x = center.x - columns.length * 176 + index * 352
    const y = center.y - 162
    const frame = makeBox('frame', { x, y }, label)
    const note = makeBox('sticky', { x: x + 34, y: y + 65 }, prompt)
    if (frame?.type !== 'frame' || note?.type !== 'sticky') return []
    return [{ ...frame, w: 332, h: 324 }, { ...note, frameId: frame.id }]
  })
}
