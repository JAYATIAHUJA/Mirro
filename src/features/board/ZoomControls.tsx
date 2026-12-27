import { EditorPopover, IconButton, PopoverAction } from '../../components/EditorControls'
import { Icon } from '../../components/Icon'
import { MAX_ZOOM, MIN_ZOOM, type Viewport, zoomAtPoint } from './coordinates'

interface ZoomControlsProps {
  viewport: Viewport
  onChange: (viewport: Viewport) => void
  hasObjects: boolean
  hasSelection: boolean
  onFitAll: () => void
  onFitSelection: () => void
  getCenter?: () => { x: number; y: number }
}

export function ZoomControls({ viewport, onChange, hasObjects, hasSelection, onFitAll, onFitSelection, getCenter }: ZoomControlsProps) {
  const percentage = Math.round(viewport.scale * 100)
  const zoomBy = (factor: number) => {
    const center = getCenter?.() ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    onChange(zoomAtPoint(viewport, center, viewport.scale * factor))
  }

  return (
    <div aria-label="Canvas zoom controls" className="editor-surface editor-zoom" role="group">
      <IconButton disabled={viewport.scale <= MIN_ZOOM} icon="minus" label="Zoom out" onClick={() => zoomBy(1 / 1.2)} />
      <EditorPopover label={`Zoom options, ${percentage}%`} trigger={<span className="editor-zoom-value">{percentage}%<Icon name="chevron" /></span>}>
        {(close) => (
          <>
            <PopoverAction disabled={!hasObjects} icon="fit" label="Fit all objects" onClick={() => { onFitAll(); close() }} />
            {hasSelection && <PopoverAction icon="fitSelection" label="Fit selection" onClick={() => { onFitSelection(); close() }} />}
            <PopoverAction icon="reset" label="Reset view" onClick={() => { onChange({ x: 0, y: 0, scale: 1 }); close() }} />
          </>
        )}
      </EditorPopover>
      <IconButton disabled={viewport.scale >= MAX_ZOOM} icon="plus" label="Zoom in" onClick={() => zoomBy(1.2)} />
    </div>
  )
}
