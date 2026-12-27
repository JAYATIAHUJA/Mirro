import type { Tool } from './BoardToolbar'

export const TOOL_KEYS: Readonly<Record<string, Tool>> = {
  v: 'select', h: 'hand', n: 'sticky', r: 'rectangle', o: 'ellipse', t: 'text', l: 'connector', a: 'arrow', f: 'frame',
}

export const FONT_SIZES = [10, 12, 14, 15, 16, 20, 24, 32, 40, 48, 64, 96] as const

export function stepFontSize(size: number, direction: 1 | -1): number {
  const sizes = direction > 0 ? FONT_SIZES : [...FONT_SIZES].reverse()
  return sizes.find(item => direction > 0 ? item > size : item < size) ?? size
}

export type ViewCommand = 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'fit-all' | 'fit-selection'

/** Excalidraw/Figma-style view shortcuts: Ctrl/⌘ +, -, 0 and Shift+1, Shift+2. */
export function viewShortcut(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): ViewCommand | null {
  if (event.altKey) return null
  if (event.ctrlKey || event.metaKey) {
    if (event.key === '=' || event.key === '+' || event.code === 'NumpadAdd') return 'zoom-in'
    if (event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract') return 'zoom-out'
    if (event.key === '0' || event.code === 'Numpad0') return 'zoom-reset'
    return null
  }
  if (event.shiftKey && event.code === 'Digit1') return 'fit-all'
  if (event.shiftKey && event.code === 'Digit2') return 'fit-selection'
  return null
}

/** Ctrl/⌘ Shift > and < change the text size of the selection. */
export function fontShortcut(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): 1 | -1 | null {
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return null
  if (event.key === '>' || event.code === 'Period') return 1
  if (event.key === '<' || event.code === 'Comma') return -1
  return null
}
