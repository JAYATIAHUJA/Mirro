import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { EditorPopover, IconButton, PopoverAction, Separator } from '../../components/EditorControls'
import type { Viewport } from './coordinates'
import type { Bounds } from './geometry'
import { COLOR_SWATCHES, TEXT_COLORS, type CanvasObject, type ObjectStylePatch } from './model'
import { placeSelectionToolbar } from './selectionPlacement'
import { FONT_SIZES, stepFontSize } from './viewShortcuts'

interface SelectionToolbarProps {
  bounds: Bounds
  objects: CanvasObject[]
  viewport: Viewport
  /** Top edge the toolbar must stay below, in container pixels. */
  minTop?: number
  onChange: (patch: ObjectStylePatch, continuous?: boolean) => void
  onCloseGroup: () => void
  onCopy: () => void
  onDelete: () => void
  onDuplicate: () => void
  onLayerChange: (direction: 'forward' | 'backward') => void
  onComment?: () => void
}

function Palette({ colors, label, value, onChange, onCommit }: {
  colors: ReadonlyArray<{ name: string; value: string }>
  label: string
  value: string | undefined
  onChange: (color: string, continuous?: boolean) => void
  onCommit: () => void
}) {
  const custom = value && !colors.some(color => color.value === value) ? value : undefined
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
          title={color.name}
          type="button"
        />
      ))}
      <label aria-pressed={!!custom} className="editor-swatch editor-swatch-custom" title="Custom color"
        style={custom ? { backgroundColor: custom } : undefined}>
        <span className="sr-only">{`${label}: custom color`}</span>
        <input onBlur={onCommit} onChange={(event) => onChange(event.target.value, true)} type="color"
          value={custom ?? value ?? '#000000'} />
      </label>
    </div>
  )
}

const shared = <T,>(values: T[]) => values.length && values.every(value => value === values[0]) ? values[0] : undefined

export function SelectionToolbar({
  bounds, objects, viewport, minTop = 54, onChange, onCloseGroup, onCopy, onDelete, onDuplicate, onLayerChange, onComment,
}: SelectionToolbarProps) {
  const ref = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0, toolbarWidth: 0, toolbarHeight: 0 })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => {
      const container = node.offsetParent as HTMLElement | null
      const next = {
        width: container?.clientWidth ?? window.innerWidth,
        height: container?.clientHeight ?? window.innerHeight,
        toolbarWidth: node.offsetWidth,
        toolbarHeight: node.offsetHeight,
      }
      setSize((current) => current.width === next.width && current.height === next.height
        && current.toolbarWidth === next.toolbarWidth && current.toolbarHeight === next.toolbarHeight ? current : next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (node.offsetParent) observer.observe(node.offsetParent)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const { left, top, placement } = placeSelectionToolbar(bounds, viewport, size,
    { width: size.toolbarWidth, height: size.toolbarHeight }, minTop)
  const panelWidth = Math.min(252, size.width - 20)
  const panelOffset = Math.max(10, Math.min(size.width - panelWidth - 10, left + (size.toolbarWidth - panelWidth) / 2)) - left
  const panelHeight = Math.max(32, placement === 'selection-above' ? top - minTop : size.height - top - size.toolbarHeight - 16)
  const boxes = objects.filter(item => item.type !== 'connector' && item.type !== 'text')
  const texts = objects.filter(item => item.type !== 'connector')
  const strokes = objects.filter(item => item.type !== 'text')
  const connectors = objects.filter(item => item.type === 'connector')
  const onlyConnectors = connectors.length === objects.length
  const fill = shared(boxes.map(item => item.fill))
  const stroke = shared(strokes.map(item => item.stroke))
  const strokeWidth = shared(strokes.map(item => item.strokeWidth)) ?? strokes[0]?.strokeWidth ?? 1
  const textColor = shared(texts.map(item => item.textColor))
  const fontSize = shared(texts.map(item => item.fontSize))
  const textAlign = shared(texts.map(item => item.textAlign))
  const arrow = connectors.length > 0 && connectors.every(item => item.arrowHead === 'end')
  const tipSide = placement === 'selection-above' ? 'above' : 'below'
  const lineLabel = onlyConnectors ? 'Line' : 'Border'

  return (
    <section
      aria-label={objects.length === 1 ? 'Object formatting' : 'Selection formatting'}
      className="editor-surface editor-selection"
      ref={ref}
      style={{
        left, top, '--selection-panel-offset': `${panelOffset}px`, '--selection-panel-height': `${panelHeight}px`,
      } as CSSProperties}
    >
      {objects.length > 1 && <span className="editor-selection-count">{objects.length} selected</span>}
      {boxes.length > 0 && (
        <EditorPopover icon="fill" label="Fill color" placement={placement} tipSide={tipSide}
          trigger={<span aria-hidden="true" className="editor-color-indicator" style={{ backgroundColor: fill ?? 'transparent' }} />}>
          {() => (
            <div className="editor-format-panel">
              <span className="editor-field-label">Fill color</span>
              <Palette colors={COLOR_SWATCHES} label="Fill" onChange={(value, continuous) => onChange({ fill: value }, continuous)}
                onCommit={onCloseGroup} value={fill} />
            </div>
          )}
        </EditorPopover>
      )}
      {strokes.length > 0 && (
        <EditorPopover icon="stroke" label={`${lineLabel} style`} placement={placement} tipSide={tipSide}>
          {() => (
            <div className="editor-format-panel">
              <span className="editor-field-label">{lineLabel} color</span>
              <Palette colors={TEXT_COLORS} label={`${lineLabel} color`} onChange={(value, continuous) => onChange({ stroke: value }, continuous)}
                onCommit={onCloseGroup} value={stroke} />
              <label className="editor-field-row">
                <span>{lineLabel} width</span>
                <input min={0} max={onlyConnectors ? 8 : 6} onBlur={onCloseGroup} onChange={(event) => onChange({ strokeWidth: Number(event.target.value) }, true)}
                  onKeyUp={onCloseGroup} onPointerUp={onCloseGroup} type="range" value={strokeWidth} />
                <output aria-hidden="true">{strokeWidth}</output>
              </label>
            </div>
          )}
        </EditorPopover>
      )}
      {texts.length > 0 && (
        <>
          <IconButton disabled={fontSize !== undefined && fontSize <= FONT_SIZES[0]} icon="text-smaller" label="Decrease text size"
            onClick={() => onChange({ fontSize: stepFontSize(fontSize ?? texts[0]!.fontSize, -1) })} shortcut="Ctrl/⌘ Shift <" tipSide={tipSide} />
          <EditorPopover label={`Text style${fontSize ? `, ${fontSize} px` : ''}`} placement={placement} tipSide={tipSide}
            trigger={<span className="editor-font-size">{fontSize ?? '—'}</span>}>
            {() => (
              <div className="editor-format-panel">
                <span className="editor-field-label">Text color</span>
                <Palette colors={TEXT_COLORS} label="Text color" onChange={(value, continuous) => onChange({ textColor: value }, continuous)}
                  onCommit={onCloseGroup} value={textColor} />
                <div className="editor-field-row">
                  <label htmlFor="selection-text-size">Text size</label>
                  <select id="selection-text-size" onChange={(event) => onChange({ fontSize: Number(event.target.value) })} value={fontSize ?? ''}>
                    {fontSize === undefined && <option value="">Mixed</option>}
                    {Array.from(new Set([...FONT_SIZES, ...(fontSize ? [fontSize] : [])])).sort((a, b) => a - b).map((value) => (
                      <option key={value} value={value}>{value} px</option>
                    ))}
                  </select>
                </div>
                <div aria-label="Text alignment" className="editor-align" role="group">
                  {(['left', 'center', 'right'] as const).map((align) => (
                    <IconButton aria-pressed={textAlign === align} icon={`align-${align}`} key={align} label={`Align ${align}`}
                      onClick={() => onChange({ textAlign: align })} />
                  ))}
                </div>
              </div>
            )}
          </EditorPopover>
          <IconButton disabled={fontSize !== undefined && fontSize >= FONT_SIZES[FONT_SIZES.length - 1]} icon="text-larger" label="Increase text size"
            onClick={() => onChange({ fontSize: stepFontSize(fontSize ?? texts[0]!.fontSize, 1) })} shortcut="Ctrl/⌘ Shift >" tipSide={tipSide} />
        </>
      )}
      {connectors.length > 0 && (
        <IconButton aria-pressed={arrow} icon="arrow" label="Arrowhead"
          onClick={() => onChange({ arrowHead: arrow ? 'none' : 'end' })} tipSide={tipSide} />
      )}
      {onComment && <IconButton icon="comment" label="Comment on object" onClick={onComment} tipSide={tipSide} />}
      <Separator />
      <EditorPopover icon="more" label="Selection actions" placement={placement} tipSide={tipSide}>
        {(close) => (
          <>
            <PopoverAction icon="copy" label="Copy" onClick={() => { onCopy(); close() }} shortcut="Ctrl/⌘ C" />
            <PopoverAction icon="duplicate" label="Duplicate" onClick={() => { onDuplicate(); close() }} shortcut="Ctrl/⌘ D" />
            <PopoverAction icon="forward" label="Bring forward" onClick={() => { onLayerChange('forward'); close() }} shortcut="Ctrl/⌘ ]" />
            <PopoverAction icon="backward" label="Send backward" onClick={() => { onLayerChange('backward'); close() }} shortcut="Ctrl/⌘ [" />
            <PopoverAction className="editor-danger" icon="delete" label="Delete" onClick={() => { close(); onDelete() }} shortcut="Del" />
          </>
        )}
      </EditorPopover>
    </section>
  )
}
