import { describe, expect, it } from 'vitest'
import { getObjectBounds } from '../board/geometry'
import { makeTemplate, TEMPLATE_CATEGORIES, TEMPLATES } from './boardTemplates'

describe('template catalog', () => {
  it('offers templates in every category, each building valid board objects', () => {
    for (const category of TEMPLATE_CATEGORIES) expect(TEMPLATES.some(item => item.category === category)).toBe(true)
    for (const template of TEMPLATES) {
      const objects = template.build({ x: 0, y: 0 })
      expect(objects.length, template.id).toBeGreaterThan(2)
      const ids = new Set(objects.map(item => item.id))
      expect(ids.size).toBe(objects.length)
      for (const object of objects) {
        if (object.type === 'connector') {
          for (const end of [object.start, object.end]) expect(end.kind === 'free' || ids.has(end.targetId)).toBe(true)
        } else {
          expect(object.w).toBeGreaterThan(0)
          if (object.type !== 'text') expect(object.fill).toMatch(/^#[\da-f]{6}$/i)
          if (object.frameId) expect(ids.has(object.frameId)).toBe(true)
        }
        expect(() => getObjectBounds(object, objects)).not.toThrow()
      }
    }
    expect(makeTemplate('unknown', { x: 0, y: 0 })).toEqual([])
  })
})
