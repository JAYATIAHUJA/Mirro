import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { EditorPopover, IconButton, PopoverAction, Separator } from '../../components/EditorControls'
import type { Viewport } from './coordinates'
import type { Bounds } from './geometry'
import { COLOR_SWATCHES, isBoxObject, MIN_OBJECT_SIZE, TEXT_COLORS, type CanvasObject, type ObjectStylePatch, type ShapeKind } from './model'
import { ARRANGE_COMMANDS, arrangeable, type ArrangeCommand } from './layoutTools'
import { SHAPE_KINDS, shapeLabel, STROKE_STYLES } from './shapes'
import { CONNECTOR_ROUTINGS } from './connectorRoute'

const ROUTING_GLYPHS = { straight: 'M3 13 L25 3', elbow: 'M3 13 H12 Q14 13 14 11 V5 Q14 3 16 3 H25', curved: 'M3 13 C14 13 14 3 25 3' } as const
import { ShapeGlyph } from './ShapeGlyph'
import type { IconName } from '../../components/Icon'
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
  onArrange?: (command: ArrangeCommand) => void
  onResize?: (bounds: Bounds) => void
}

const ARRANGE_ICONS: Record<ArrangeCommand, IconName> = {
  'align-left': 'align-obj-left', 'align-center': 'align-obj-center', 'align-right': 'align-obj-right',
  'align-top': 'align-obj-top', 'align-middle': 'align-obj-middle', 'align-bottom': 'align-obj-bottom',
  'distribute-horizontal': 'distribute-h', 'distribute-vertical': 'distribute-v', tidy: 'tidy',
}

/** Exact width and height, applied on Enter or when the field loses focus. */
function SizeFields({ bounds, onResize }: { bounds: Bounds; onResize: (bounds: Bounds) => void }) {
  const [w, setW] = useState(String(Math.round(bounds.w)))
  const [h, setH] = useState(String(Math.round(bounds.h)))
  const commit = () => {
    const width = Number(w), height = Number(h)
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    const next = { x: bounds.x, y: bounds.y, w: Math.max(MIN_OBJECT_SIZE, Math.min(20_000, width)), h: Math.max(MIN_OBJECT_SIZE, Math.min(20_000, height)) }
    if (next.w !== bounds.w || next.h !== bounds.h) onResize(next)
  }
  const field = (label: string, value: string, set: (value: string) => void) => (
    <label className="editor-size-field">
      <span>{label}</span>
      <input inputMode="numeric" min={MIN_OBJECT_SIZE} onBlur={commit} onChange={(event) => set(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') commit() }} type="number" value={value} />
    </label>
  )
  return (
    <div className="editor-format-panel">
      <span className="editor-field-label">Size</span>
      <div className="editor-size-row">{field('W', w, setW)}{field('H', h, setH)}</div>
    </div>
  )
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
  bounds, objects, viewport, minTop = 54, onChange, onCloseGroup, onCopy, onDelete, onDuplicate, onLayerChange, onComment, onArrange, onResize,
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
  const routing = shared(connectors.map(item => item.routing ?? 'straight'))
  const strokeStyle = shared(strokes.map(item => item.strokeStyle ?? 'solid'))
  const rectangles = objects.filter(item => item.type === 'rectangle')
  const shape: ShapeKind | undefined = rectangles.length === objects.length ? shared(rectangles.map(item => item.shape ?? 'rectangle')) : undefined
  const single = objects.length === 1 && isBoxObject(objects[0]!) ? objects[0] : undefined
  const canArrange = !!onArrange && arrangeable(objects).length > 1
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
      {rectangles.length === objects.length && (
        <EditorPopover label={`Shape, ${shape ? shapeLabel(shape) : 'mixed'}`} placement={placement} tipSide={tipSide}
          trigger={<ShapeGlyph kind={shape ?? 'rectangle'} />}>
          {(close) => (
            <div className="editor-format-panel">
              <span className="editor-field-label">Change shape</span>
              <div className="editor-shape-grid" role="group" aria-label="Change shape">
                {SHAPE_KINDS.map(({ kind, label }) => (
                  <button aria-label={label} aria-pressed={shape === kind} className="editor-shape-option" key={kind}
                    onClick={() => { onChange({ shape: kind }); close() }} title={label} type="button">
                    <ShapeGlyph kind={kind} />
                  </button>
                ))}
              </div>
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
              <div aria-label={`${lineLabel} pattern`} className="editor-segmented" role="group">
                {STROKE_STYLES.map(({ style, label }) => (
                  <button aria-pressed={strokeStyle === style} key={style} onClick={() => onChange({ strokeStyle: style })} type="button">
                    <svg aria-hidden="true" viewBox="0 0 28 8"><path d="M2 4h24" stroke="currentColor" strokeLinecap="round" strokeWidth="2"
                      strokeDasharray={style === 'dashed' ? '6 4' : style === 'dotted' ? '0.1 4' : undefined} /></svg>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              {connectors.length > 0 && (
                <>
                  <span className="editor-field-label">Route</span>
                  <div aria-label="Line route" className="editor-segmented" role="group">
                    {CONNECTOR_ROUTINGS.map(({ routing: value, label }) => (
                      <button aria-pressed={routing === value} key={value} onClick={() => onChange({ routing: value })} type="button">
                        <svg aria-hidden="true" viewBox="0 0 28 16"><path d={ROUTING_GLYPHS[value]} fill="none" stroke="currentColor"
                          strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></svg>
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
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
      {single && onResize && (
        <EditorPopover icon="size" label={`Size, ${Math.round(single.w)} by ${Math.round(single.h)}`} placement={placement} tipSide={tipSide}>
          {() => <SizeFields bounds={single} key={`${single.id}:${single.w}:${single.h}`} onResize={onResize} />}
        </EditorPopover>
      )}
      {canArrange && (
        <EditorPopover icon="align-obj-left" label="Arrange" placement={placement} tipSide={tipSide}>
          {(close) => (
            <>
              {ARRANGE_COMMANDS.map(({ command, label }) => (
                <PopoverAction icon={ARRANGE_ICONS[command]} key={command} label={label} onClick={() => { onArrange!(command); close() }} />
              ))}
            </>
          )}
        </EditorPopover>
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
