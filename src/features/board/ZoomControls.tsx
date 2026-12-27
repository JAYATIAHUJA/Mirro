import { EditorPopover, IconButton, PopoverAction, Separator } from '../../components/EditorControls'
import { Icon } from '../../components/Icon'
import { MAX_ZOOM, MIN_ZOOM, nextZoomStep, type Viewport, zoomAtPoint } from './coordinates'

interface ZoomControlsProps {
  viewport: Viewport
  onChange: (viewport: Viewport) => void
  hasObjects: boolean
  hasSelection: boolean
  onFitAll: () => void
  onFitSelection: () => void
  getCenter?: () => { x: number; y: number }
  minimapOpen?: boolean
  onToggleMinimap?: () => void
}

export function ZoomControls({
  viewport, onChange, hasObjects, hasSelection, onFitAll, onFitSelection, getCenter, minimapOpen, onToggleMinimap,
}: ZoomControlsProps) {
  const percentage = Math.round(viewport.scale * 100)
  const zoomTo = (scale: number) => {
    const center = getCenter?.() ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    onChange(zoomAtPoint(viewport, center, scale))
  }

  return (
    <div aria-label="Canvas zoom controls" className="editor-surface editor-zoom" role="group">
      {onToggleMinimap && <>
        <IconButton aria-pressed={!!minimapOpen} icon="map" label={minimapOpen ? 'Hide minimap' : 'Show minimap'} onClick={onToggleMinimap} shortcut="M" />
        <Separator />
      </>}
      <IconButton disabled={viewport.scale <= MIN_ZOOM} icon="minus" label="Zoom out" onClick={() => zoomTo(nextZoomStep(viewport.scale, -1))} shortcut="Ctrl/⌘ −" />
      <EditorPopover label={`Zoom options, ${percentage}%`} trigger={<span className="editor-zoom-value">{percentage}%<Icon name="chevron" /></span>}>
        {(close) => (
          <>
            <PopoverAction disabled={!hasObjects} icon="fit" label="Fit all objects" onClick={() => { onFitAll(); close() }} shortcut="Shift 1" />
            {hasSelection && <PopoverAction icon="fitSelection" label="Fit selection" onClick={() => { onFitSelection(); close() }} shortcut="Shift 2" />}
            <PopoverAction icon="reset" label="Zoom to 100%" onClick={() => { zoomTo(1); close() }} shortcut="Ctrl/⌘ 0" />
            {[0.5, 2].map((scale) => (
              <PopoverAction icon={scale < 1 ? 'minus' : 'plus'} key={scale} label={`Zoom to ${scale * 100}%`} onClick={() => { zoomTo(scale); close() }} />
            ))}
          </>
        )}
      </EditorPopover>
      <IconButton disabled={viewport.scale >= MAX_ZOOM} icon="plus" label="Zoom in" onClick={() => zoomTo(nextZoomStep(viewport.scale, 1))} shortcut="Ctrl/⌘ +" />
    </div>
  )
}
