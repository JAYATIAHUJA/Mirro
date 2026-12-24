import { Icon } from '../../components/Icon'
import { MAX_ZOOM, MIN_ZOOM, type Viewport, zoomAtPoint } from './coordinates'

interface ZoomControlsProps {
  viewport: Viewport
  onChange: (viewport: Viewport) => void
  hasObjects: boolean
  hasSelection: boolean
  onFitAll: () => void
  onFitSelection: () => void
}

export function ZoomControls({
  viewport,
  onChange,
  hasObjects,
  hasSelection,
  onFitAll,
  onFitSelection,
}: ZoomControlsProps) {
  const zoomBy = (factor: number) => {
    const center = { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    onChange(zoomAtPoint(viewport, center, viewport.scale * factor))
  }

  return (
    <div
      aria-label="Canvas zoom controls"
      className="absolute bottom-5 right-5 z-20 flex h-11 items-center gap-1 rounded-2xl border border-line bg-panel px-1.5 shadow-toolbar"
    >
      <button
        aria-label="Fit all objects"
        className="control-button"
        disabled={!hasObjects}
        onClick={onFitAll}
        title="Fit all objects"
        type="button"
      >
        <Icon name="fit" className="h-4 w-4" />
      </button>
      <button
        aria-label="Fit selection"
        className="control-button"
        disabled={!hasSelection}
        onClick={onFitSelection}
        title="Fit selection"
        type="button"
      >
        <Icon name="fitSelection" className="h-4 w-4" />
      </button>
      <div aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <button
        aria-label="Zoom out"
        className="control-button"
        disabled={viewport.scale <= MIN_ZOOM}
        onClick={() => zoomBy(1 / 1.2)}
        title="Zoom out"
        type="button"
      >
        <Icon name="minus" className="h-4 w-4" />
      </button>
      <button
        aria-label="Reset zoom and position"
        className="min-w-[4.25rem] rounded-lg px-2 py-1 text-xs font-semibold tabular-nums text-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onClick={() => onChange({ x: 0, y: 0, scale: 1 })}
        title="Reset view"
        type="button"
      >
        {Math.round(viewport.scale * 100)}%
      </button>
      <button
        aria-label="Zoom in"
        className="control-button"
        disabled={viewport.scale >= MAX_ZOOM}
        onClick={() => zoomBy(1.2)}
        title="Zoom in"
        type="button"
      >
        <Icon name="plus" className="h-4 w-4" />
      </button>
      <div aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <button
        aria-label="Reset canvas view"
        className="control-button"
        onClick={() => onChange({ x: 0, y: 0, scale: 1 })}
        title="Reset view"
        type="button"
      >
        <Icon name="reset" className="h-4 w-4" />
      </button>
    </div>
  )
}
