import { useState } from 'react'
import { EditorPopover, IconButton, PopoverAction, Separator } from '../../components/EditorControls'
import { Icon } from '../../components/Icon'

export type Tool =
  | 'select' | 'hand' | 'sticky' | 'rectangle' | 'ellipse' | 'text' | 'connector' | 'arrow' | 'frame'

interface BoardToolbarProps {
  activeTool: Tool
  onChange: (tool: Tool) => void
  /** Viewers and commenters only navigate and select. */
  readOnly?: boolean
}

const tools = {
  select: { label: 'Select and move', key: 'V' },
  hand: { label: 'Pan canvas', key: 'H / Space' },
  sticky: { label: 'Sticky note', key: 'N' },
  rectangle: { label: 'Rectangle', key: 'R' },
  ellipse: { label: 'Ellipse', key: 'O' },
  text: { label: 'Text', key: 'T' },
  connector: { label: 'Connector', key: 'L' },
  arrow: { label: 'Directional arrow', key: 'A' },
  frame: { label: 'Frame', key: 'F' },
} satisfies Record<Tool, { label: string; key?: string }>

const shapes = ['rectangle', 'ellipse'] as const
const lines = ['connector', 'arrow'] as const

export function BoardToolbar({ activeTool, onChange, readOnly = false }: BoardToolbarProps) {
  const [lastShape, setLastShape] = useState<(typeof shapes)[number]>('rectangle')
  const [lastLine, setLastLine] = useState<(typeof lines)[number]>('connector')
  const shapeActive = activeTool === 'rectangle' || activeTool === 'ellipse'
  const lineActive = activeTool === 'connector' || activeTool === 'arrow'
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
  const group = (label: string, options: readonly ('rectangle' | 'ellipse' | 'connector' | 'arrow')[], current: Tool, active: boolean) => (
    <EditorPopover current={active} icon={current} label={label} placement="tools" tipSide="right" trigger={<Icon className="editor-tool-chevron" name="chevron" />}>
      {(close) => options.map((tool) => {
        const { label: name, key } = tools[tool] as { label: string; key?: string }
        return <PopoverAction aria-pressed={activeTool === tool} icon={tool} key={tool} label={name} onClick={() => { choose(tool); close() }} shortcut={key} />
      })}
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
      {group('Shapes', shapes, shapeActive ? activeTool : lastShape, shapeActive)}
      {group('Lines', lines, lineActive ? activeTool : lastLine, lineActive)}
      {button('frame')}
      </>}
    </div>
  )
}
