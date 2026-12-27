import { useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import { getConnectorPoints } from '../board/geometry'
import { isBoxObject } from '../board/model'
import { boundsOf } from '../board/pasteContent'
import { cornerRadius, isRectLike, shapePath } from '../board/shapes'
import { TEMPLATE_CATEGORIES, TEMPLATES, type BoardTemplate, type TemplateCategory } from './boardTemplates'

function TemplatePreview({ template }: { template: BoardTemplate }) {
  const objects = useMemo(() => template.build({ x: 0, y: 0 }), [template])
  const bounds = boundsOf(objects, objects)
  if (!bounds) return null
  const pad = 24
  return (
    <svg aria-hidden="true" className="template-preview" preserveAspectRatio="xMidYMid meet"
      viewBox={`${bounds.x - pad} ${bounds.y - pad} ${bounds.w + pad * 2} ${bounds.h + pad * 2}`}>
      {objects.map(object => {
        if (!isBoxObject(object)) {
          const [a, b] = getConnectorPoints(object, objects)
          return <line key={object.id} stroke="#8d86c9" strokeWidth={6} x1={a.x} x2={b.x} y1={a.y} y2={b.y} />
        }
        if (object.type === 'text') return null
        const common = { fill: object.fill, stroke: object.type === 'frame' ? '#c9c4d6' : 'none', strokeWidth: 6 }
        if (object.type === 'ellipse') return <ellipse key={object.id} {...common} cx={object.x + object.w / 2} cy={object.y + object.h / 2} rx={object.w / 2} ry={object.h / 2} />
        if (object.type === 'rectangle' && !isRectLike(object.shape)) {
          return <path key={object.id} {...common} d={shapePath(object.shape, object.w, object.h)} stroke="#b9b3cc" transform={`translate(${object.x} ${object.y})`} />
        }
        const radius = object.type === 'sticky' ? 8 : object.type === 'rectangle' ? cornerRadius(object.shape, object.w, object.h) : 12
        return <rect key={object.id} {...common} height={object.h} rx={radius} width={object.w} x={object.x} y={object.y} />
      })}
    </svg>
  )
}

export function TemplateGallery({ disabled, onInsert }: { disabled: boolean; onInsert: (template: BoardTemplate) => void }) {
  const [category, setCategory] = useState<TemplateCategory | 'All'>('All')
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const visible = TEMPLATES.filter(item => (category === 'All' || item.category === category)
    && (!needle || `${item.name} ${item.description} ${item.category}`.toLowerCase().includes(needle)))
  return (
    <section aria-label="Templates" className="template-gallery">
      <h2>Templates</h2>
      <label className="template-search">
        <Icon name="search" />
        <span className="sr-only">Search templates</span>
        <input onChange={event => setQuery(event.target.value)} placeholder="Search templates" type="search" value={query} />
      </label>
      <div aria-label="Template categories" className="template-categories" role="group">
        {(['All', ...TEMPLATE_CATEGORIES] as const).map(item => (
          <button aria-pressed={category === item} key={item} onClick={() => setCategory(item)} type="button">{item}</button>
        ))}
      </div>
      <div className="template-grid">
        {visible.map(item => (
          <button className="template-card" disabled={disabled} key={item.id} onClick={() => onInsert(item)} type="button"
            aria-label={`Insert ${item.name} template`}>
            <TemplatePreview template={item} />
            <strong>{item.name}</strong>
            <small>{item.description}</small>
          </button>
        ))}
        {!visible.length && <p className="discussion-context">No templates match “{query}”.</p>}
      </div>
    </section>
  )
}
