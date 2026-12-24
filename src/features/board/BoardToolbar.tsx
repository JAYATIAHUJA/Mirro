import { Icon } from '../../components/Icon'

export type Tool =
  | 'select'
  | 'hand'
  | 'sticky'
  | 'rectangle'
  | 'ellipse'
  | 'text'
  | 'connector'
  | 'arrow'
  | 'frame'

interface BoardToolbarProps {
  activeTool: Tool
  onChange: (tool: Tool) => void
}

const groups: { id: Tool; label: string }[][] = [
  [
    { id: 'select', label: 'Select and move' },
    { id: 'hand', label: 'Pan canvas' },
  ],
  [
    { id: 'sticky', label: 'Sticky note' },
    { id: 'rectangle', label: 'Rectangle' },
    { id: 'ellipse', label: 'Ellipse' },
    { id: 'text', label: 'Text' },
  ],
  [
    { id: 'connector', label: 'Connector' },
    { id: 'arrow', label: 'Directional arrow' },
    { id: 'frame', label: 'Frame' },
  ],
]

const shortcuts: Partial<Record<Tool, string>> = {
  select: 'V',
  hand: 'H / Space',
  sticky: 'N',
  rectangle: 'R',
  ellipse: 'O',
  text: 'T',
}

export function BoardToolbar({ activeTool, onChange }: BoardToolbarProps) {
  return (
    <div
      aria-label="Canvas tools"
      className="absolute left-5 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-1 rounded-2xl border border-line bg-panel p-1.5 shadow-toolbar max-sm:bottom-4 max-sm:left-1/2 max-sm:right-auto max-sm:top-auto max-sm:max-w-[calc(100vw-1rem)] max-sm:-translate-x-1/2 max-sm:translate-y-0 max-sm:flex-row max-sm:overflow-x-auto max-sm:rounded-xl max-sm:p-1 no-scrollbar"
      role="toolbar"
    >
      {groups.map((group, groupIndex) => (
        <div className="flex flex-col gap-1 max-sm:flex-row" key={groupIndex}>
          {groupIndex > 0 && <div aria-hidden="true" className="mx-2 my-1 h-px bg-line max-sm:mx-0.5 max-sm:my-2 max-sm:h-5 max-sm:w-px" />}
          {group.map((tool) => (
            <button
              aria-label={tool.label}
              aria-keyshortcuts={shortcuts[tool.id]?.replace(' / ', ' ')}
              aria-pressed={activeTool === tool.id}
              className={`tool-button ${activeTool === tool.id ? 'tool-button-active' : ''}`}
              key={tool.id}
              onClick={() => onChange(tool.id)}
              title={shortcuts[tool.id] ? `${tool.label} (${shortcuts[tool.id]})` : tool.label}
              type="button"
            >
              <Icon name={tool.id} />
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
