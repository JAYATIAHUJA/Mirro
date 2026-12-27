import { useState } from 'react'
import { EditorPopover, IconButton, PopoverAction, Separator } from '../../components/EditorControls'
import { Icon } from '../../components/Icon'
import type { ShapeKind } from './model'
import { SHAPE_KINDS, shapeLabel } from './shapes'
import { ShapeGlyph } from './ShapeGlyph'

export type Tool =
  | 'select' | 'hand' | 'sticky' | 'rectangle' | 'ellipse' | 'text' | 'connector' | 'arrow' | 'frame'

interface BoardToolbarProps {
  activeTool: Tool
  onChange: (tool: Tool) => void
  /** Outline the shape tool draws; the picker updates it. */
  shapeKind?: ShapeKind
  onShapeKindChange?: (kind: ShapeKind) => void
  /** Viewers and commenters only navigate and select. */
  readOnly?: boolean
}

const tools = {
  select: { label: 'Select and move', key: 'V' },
  hand: { label: 'Pan canvas', key: 'H / Space' },
  sticky: { label: 'Sticky note', key: 'N' },
  rectangle: { label: 'Shape', key: 'R' },
  ellipse: { label: 'Ellipse', key: 'O' },
  text: { label: 'Text', key: 'T' },
  connector: { label: 'Connector', key: 'L' },
  arrow: { label: 'Directional arrow', key: 'A' },
  frame: { label: 'Frame', key: 'F' },
} satisfies Record<Tool, { label: string; key?: string }>

const lines = ['connector', 'arrow'] as const

export function BoardToolbar({ activeTool, onChange, shapeKind = 'rectangle', onShapeKindChange, readOnly = false }: BoardToolbarProps) {
  const [lastLine, setLastLine] = useState<(typeof lines)[number]>('connector')
  const [lastShape, setLastShape] = useState<'rectangle' | 'ellipse'>('rectangle')
  const shapeActive = activeTool === 'rectangle' || activeTool === 'ellipse'
  const lineActive = activeTool === 'connector' || activeTool === 'arrow'
  const shownShape = shapeActive ? activeTool : lastShape
  const choose = (tool: Tool) => {
    if (tool === 'rectangle' || tool === 'ellipse') setLastShape(tool)
    if (tool === 'connector' || tool === 'arrow') setLastLine(tool)
    onChange(tool)
  }
  const button = (tool: 'select' | 'hand' | 'sticky' | 'text' | 'frame') => {
    const { label, key } = tools[tool] as { label: string; key?: string }
    return (
      <IconButton
        aria-keyshortcuts={key?.replace(' / ', ' ')}
        aria-pressed={activeTool === tool}
        icon={tool}
        label={label}
        onClick={() => choose(tool)}
        shortcut={key}
        tipSide="right"
      />
    )
  }
  const lineGroup = (
    <EditorPopover current={lineActive} icon={lineActive ? activeTool : lastLine} label="Lines" placement="tools" tipSide="right"
      trigger={<Icon className="editor-tool-chevron" name="chevron" />}>
      {(close) => lines.map((tool) => (
        <PopoverAction aria-pressed={activeTool === tool} icon={tool} key={tool} label={tools[tool].label}
          onClick={() => { choose(tool); close() }} shortcut={tools[tool].key} />
      ))}
    </EditorPopover>
  )
  const shapeName = shownShape === 'ellipse' ? 'Ellipse' : shapeLabel(shapeKind)
  const shapeGroup = (
    <EditorPopover current={shapeActive} label={`Shapes, ${shapeName}`} placement="tools" tipSide="right"
      trigger={<><ShapeGlyph kind={shownShape === 'ellipse' ? 'ellipse' : shapeKind} /><Icon className="editor-tool-chevron" name="chevron" /></>}>
      {(close) => (
        <div className="editor-shape-picker">
          <span className="editor-field-label">Shapes</span>
          <div className="editor-shape-grid" role="group" aria-label="Shape library">
            {SHAPE_KINDS.map(({ kind, label }) => (
              <button aria-label={label} aria-pressed={activeTool === 'rectangle' && shapeKind === kind} className="editor-shape-option" key={kind}
                onClick={() => { onShapeKindChange?.(kind); choose('rectangle'); close() }} title={label} type="button">
                <ShapeGlyph kind={kind} />
              </button>
            ))}
            <button aria-label="Ellipse" aria-pressed={activeTool === 'ellipse'} className="editor-shape-option"
              onClick={() => { choose('ellipse'); close() }} title="Ellipse (O)" type="button">
              <ShapeGlyph kind="ellipse" />
            </button>
          </div>
          <p className="editor-shape-hint">Drag on the board to draw at any size. Hold Shift for equal sides, Alt to draw from the centre.</p>
        </div>
      )}
    </EditorPopover>
  )

  return (
    <div aria-label="Canvas tools" className="editor-surface editor-tools" role="group">
      {button('select')}
      {button('hand')}
      {!readOnly && <>
      <Separator />
      {button('sticky')}
      {button('text')}
      {shapeGroup}
      {lineGroup}
      {button('frame')}
      </>}
    </div>
  )
}
