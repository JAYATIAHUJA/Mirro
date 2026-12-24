import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { EditorPopover, IconButton, PopoverAction, Separator } from '../../components/EditorControls'
import type { Viewport } from './coordinates'
import type { Bounds } from './geometry'
import { COLOR_SWATCHES, TEXT_COLORS, type CanvasObject, type ObjectStylePatch } from './model'
import { placeSelectionToolbar } from './selectionPlacement'

interface SelectionToolbarProps {
  bounds: Bounds
  count: number
  object?: CanvasObject
  viewport: Viewport
  onChange: (patch: ObjectStylePatch) => void
  onCloseGroup: () => void
  onCopy: () => void
  onDelete: () => void
  onDuplicate: () => void
  onLayerChange: (direction: 'forward' | 'backward') => void
}

const fills = COLOR_SWATCHES
const inkNames: Record<(typeof TEXT_COLORS)[number], string> = {
  '#28272e': 'Graphite',
  '#696774': 'Slate',
  '#5953c8': 'Iris',
  '#8c4f45': 'Clay',
}
const inks = TEXT_COLORS.map((value) => ({ name: inkNames[value], value }))

function Palette({ colors, label, value, onChange }: {
  colors: ReadonlyArray<{ name: string; value: string }>
  label: string
  value: string
  onChange: (color: string) => void
}) {
  return (
    <div aria-label={label} className="editor-palette" role="group">
      {colors.map((color) => (
        <button
          aria-label={`${label}: ${color.name}`}
          aria-pressed={color.value === value}
          className="editor-swatch"
          key={color.value}
          onClick={() => onChange(color.value)}
          style={{ backgroundColor: color.value }}
          type="button"
        />
      ))}
    </div>
  )
}

export function SelectionToolbar({
  bounds, count, object, viewport, onChange, onCloseGroup, onCopy, onDelete, onDuplicate, onLayerChange,
}: SelectionToolbarProps) {
  const ref = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0, toolbarWidth: 0, toolbarHeight: 0 })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => {
      const next = {
        width: window.innerWidth,
        height: window.innerHeight,
        toolbarWidth: node.offsetWidth,
        toolbarHeight: node.offsetHeight,
      }
      setSize((current) => current.width === next.width && current.height === next.height
        && current.toolbarWidth === next.toolbarWidth && current.toolbarHeight === next.toolbarHeight ? current : next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const { left, top, placement } = placeSelectionToolbar(bounds, viewport, size, { width: size.toolbarWidth, height: size.toolbarHeight })
  const panelWidth = Math.min(232, size.width - 20)
  const panelOffset = Math.max(10, Math.min(size.width - panelWidth - 10, left + (size.toolbarWidth - panelWidth) / 2)) - left
  const panelHeight = Math.max(32, placement === 'selection-above' ? top - 54 : size.height - top - size.toolbarHeight - 16)
  const box = object && object.type !== 'connector' && object.type !== 'text' ? object : undefined
  const text = object && object.type !== 'connector' ? object : undefined
  const stroke = object && object.type !== 'text' ? object : undefined
  const connector = object?.type === 'connector' ? object : undefined
  const widthLabel = connector ? 'Line width' : 'Border width'
  const tipSide = placement === 'selection-above' ? 'above' : 'below'

  return (
    <section
      aria-label={object ? 'Object formatting' : 'Selection actions'}
      className="editor-surface editor-selection"
      ref={ref}
      style={{
        left, top, '--selection-panel-offset': `${panelOffset}px`, '--selection-panel-height': `${panelHeight}px`,
      } as CSSProperties}
    >
      {box && (
        <EditorPopover icon="fill" label="Fill color" placement={placement} tipSide={tipSide}
          trigger={<span aria-hidden="true" className="editor-color-indicator" style={{ backgroundColor: box.fill }} />}>
          {() => (
            <div className="editor-format-panel">
              <span className="editor-field-label">Fill color</span>
              <Palette colors={fills} label="Fill" onChange={(fill) => onChange({ fill })} value={box.fill} />
            </div>
          )}
        </EditorPopover>
      )}
      {stroke && (
        <EditorPopover icon="stroke" label={connector ? 'Line style' : 'Border style'} placement={placement} tipSide={tipSide}>
          {() => (
            <div className="editor-format-panel">
              <span className="editor-field-label">{connector ? 'Line color' : 'Border color'}</span>
              <Palette colors={inks} label={connector ? 'Line color' : 'Border color'} onChange={(value) => onChange({ stroke: value })} value={stroke.stroke} />
              <label className="editor-field-row">
                <span>{widthLabel}</span>
                <input min={1} max={6} onBlur={onCloseGroup} onChange={(event) => onChange({ strokeWidth: Number(event.target.value) })}
                  onKeyUp={onCloseGroup} onPointerUp={onCloseGroup} type="range" value={stroke.strokeWidth} />
                <output aria-hidden="true">{stroke.strokeWidth}</output>
              </label>
            </div>
          )}
        </EditorPopover>
      )}
      {text && (
        <EditorPopover icon="text" label="Text style" placement={placement} tipSide={tipSide}>
          {() => (
            <div className="editor-format-panel">
              <span className="editor-field-label">Text color</span>
              <Palette colors={inks} label="Text color" onChange={(textColor) => onChange({ textColor })} value={text.textColor} />
              <div className="editor-field-row">
                <label htmlFor="selection-text-size">Text size</label>
                <select id="selection-text-size" onChange={(event) => onChange({ fontSize: Number(event.target.value) })} value={text.fontSize}>
                  {Array.from(new Set([12, 14, 15, 16, 20, 24, 32, 40, text.fontSize])).sort((a, b) => a - b).map((size) => (
                    <option key={size} value={size}>{size} px</option>
                  ))}
                </select>
              </div>
              <div aria-label="Text alignment" className="editor-align" role="group">
                {(['left', 'center', 'right'] as const).map((align) => (
                  <IconButton aria-pressed={text.textAlign === align} icon={`align-${align}`} key={align} label={`Align ${align}`}
                    onClick={() => onChange({ textAlign: align })} />
                ))}
              </div>
            </div>
          )}
        </EditorPopover>
      )}
      {connector && (
        <IconButton aria-pressed={connector.arrowHead === 'end'} icon="arrow" label="Arrowhead"
          onClick={() => onChange({ arrowHead: connector.arrowHead === 'end' ? 'none' : 'end' })} tipSide={tipSide} />
      )}
      {!object && <span className="editor-selection-count">{count} selected</span>}
      <Separator />
      <EditorPopover icon="more" label="Selection actions" placement={placement} tipSide={tipSide}>
        {(close) => (
          <>
            <PopoverAction icon="copy" label="Copy" onClick={() => { onCopy(); close() }} shortcut="Ctrl/⌘ C" />
            <PopoverAction icon="duplicate" label="Duplicate" onClick={() => { onDuplicate(); close() }} shortcut="Ctrl/⌘ D" />
            <PopoverAction icon="forward" label="Bring forward" onClick={() => { onLayerChange('forward'); close() }} />
            <PopoverAction icon="backward" label="Send backward" onClick={() => { onLayerChange('backward'); close() }} />
            <PopoverAction className="editor-danger" icon="delete" label="Delete" onClick={() => { close(); onDelete() }} shortcut="Del" />
          </>
        )}
      </EditorPopover>
    </section>
  )
}
