import { describe, expect, it } from 'vitest'
import {
  findPerimeterAnchor,
  getEndpointPoint,
  getMarqueeSelection,
} from './geometry'
import { screenToWorld } from './coordinates'
import type { CanvasObject, EllipseObject, RectangleObject } from './model'

const rectangle: RectangleObject = {
  id: 'rectangle-a',
  type: 'rectangle',
  x: 10,
  y: 20,
  w: 100,
  h: 60,
  text: '',
  fill: '#fffefa',
  stroke: '#aaa6b4',
  strokeWidth: 1,
  textColor: '#28272e',
  fontSize: 16,
  textAlign: 'left',
}

const ellipse: EllipseObject = {
  ...rectangle,
  id: 'ellipse-a',
  type: 'ellipse',
  x: 150,
}

describe('connector and selection geometry', () => {
  it('keeps normalized connector anchors attached after target geometry changes', () => {
    const anchor = findPerimeterAnchor(rectangle, { x: 110, y: 50 })
    const endpoint = { kind: 'bound' as const, targetId: rectangle.id, anchor }
    const resized = { ...rectangle, x: 30, y: 40, w: 200, h: 100 }

    expect(getEndpointPoint(endpoint, [resized])).toEqual({ x: 230, y: 90 })
  })

  it('projects ellipse anchors to its resized perimeter', () => {
    const anchor = findPerimeterAnchor(ellipse, { x: 250, y: 50 })
    const endpoint = { kind: 'bound' as const, targetId: ellipse.id, anchor }
    const resized = { ...ellipse, x: 150, y: 20, w: 200, h: 120 }
    const point = getEndpointPoint(endpoint, [resized])
    const normalized = {
      u: (point.x - resized.x) / resized.w,
      v: (point.y - resized.y) / resized.h,
    }

    expect((normalized.u - 0.5) ** 2 / 0.25 + (normalized.v - 0.5) ** 2 / 0.25).toBeCloseTo(1)
  })

  it('selects connectors by their actual segment, not only their broad bounds', () => {
    const connector: CanvasObject = {
      id: 'connector-a',
      type: 'connector',
      text: '',
      start: { kind: 'free', x: 0, y: 100 },
      end: { kind: 'free', x: 100, y: 0 },
      stroke: '#5953c8',
      strokeWidth: 2,
      arrowHead: 'end',
    }
    const objects: CanvasObject[] = [rectangle, connector]

    expect(
      getMarqueeSelection(objects, { x: 45, y: 45, w: 10, h: 10 }, 'intersect', 0),
    ).toContain(connector.id)
    expect(
      getMarqueeSelection(objects, { x: 45, y: 45, w: 10, h: 10 }, 'contain', 0),
    ).not.toContain(connector.id)
    expect(
      getMarqueeSelection(objects, { x: 0, y: 0, w: 10, h: 10 }, 'intersect', 0),
    ).not.toContain(connector.id)
  })

  it('keeps rectangle marquee selection consistent across zoom levels', () => {
    for (const scale of [0.5, 2]) {
      const viewport = { x: 30, y: -10, scale }
      const topLeft = screenToWorld(
        { x: viewport.x + 5 * scale, y: viewport.y + 15 * scale },
        viewport,
      )
      const bottomRight = screenToWorld(
        { x: viewport.x + 115 * scale, y: viewport.y + 85 * scale },
        viewport,
      )
      const found = getMarqueeSelection(
        [rectangle],
        {
          x: topLeft.x,
          y: topLeft.y,
          w: bottomRight.x - topLeft.x,
          h: bottomRight.y - topLeft.y,
        },
        'contain',
        4 / scale,
      )

      expect(found).toContain(rectangle.id)
    }
  })
})
