import type { ShapeKind } from './model'
import { shapePath } from './shapes'

/** Small outline of a shape kind, drawn from the same geometry as the canvas. */
export function ShapeGlyph({ kind, className = 'h-5 w-5' }: { kind: ShapeKind | 'ellipse'; className?: string }) {
  const tall = kind === 'cylinder'
  const w = tall ? 13 : 17, h = tall ? 16 : 13
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth={1.6} viewBox="0 0 24 24">
      {kind === 'ellipse'
        ? <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />
        : <path d={shapePath(kind, w, h)} transform={`translate(${(24 - w) / 2} ${(24 - h) / 2})`} />}
    </svg>
  )
}
