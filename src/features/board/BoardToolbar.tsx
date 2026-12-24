import { Icon } from '../../components/Icon'

export type Tool = 'select' | 'hand' | 'sticky'

interface BoardToolbarProps {
  activeTool: Tool
  onChange: (tool: Tool) => void
}

const tools: { id: Tool; label: string }[] = [
  { id: 'select', label: 'Select and move' },
  { id: 'hand', label: 'Pan canvas' },
  { id: 'sticky', label: 'Sticky note' },
]

export function BoardToolbar({ activeTool, onChange }: BoardToolbarProps) {
  return (
    <div
      aria-label="Canvas tools"
      className="absolute left-5 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-1 rounded-2xl border border-line bg-panel p-1.5 shadow-toolbar"
      role="toolbar"
    >
      {tools.map((tool, index) => (
        <div className="contents" key={tool.id}>
          {index === 2 && <div aria-hidden="true" className="mx-2 my-1 h-px bg-line" />}
          <button
            aria-label={tool.label}
            aria-pressed={activeTool === tool.id}
            className={`tool-button ${activeTool === tool.id ? 'tool-button-active' : ''}`}
            onClick={() => onChange(tool.id)}
            title={tool.label}
            type="button"
          >
            <Icon name={tool.id} />
          </button>
        </div>
      ))}
    </div>
  )
}
