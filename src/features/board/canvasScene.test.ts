import { describe, expect, it } from 'vitest'
import { buildCanvasScene, getCanvasView, getPreviewConnectorGeometry, isBoxInView, isConnectorInView } from './canvasScene'
import { getConnectorPoints } from './geometry'
import { boardHistoryReducer, createBoardHistory } from './boardHistory'
import { getMovementIds, type ConnectorObject, type FrameObject, type RectangleObject } from './model'

const box: RectangleObject = {
  type: 'rectangle', id: 'box', x: -260, y: 100, w: 50, h: 40, text: '',
  fill: '#fffefa', stroke: '#aaa6b4', strokeWidth: 1, textColor: '#28272e', textAlign: 'left', fontSize: 15,
}
const target = { ...box, id: 'far', x: 850 }
const crossing: ConnectorObject = {
  type: 'connector', id: 'crossing', text: '', stroke: '#5953c8', strokeWidth: 2, arrowHead: 'end',
  start: { kind: 'bound', targetId: box.id, anchor: { u: 1, v: 0.5 } },
  end: { kind: 'bound', targetId: target.id, anchor: { u: 0, v: 0.5 } },
}

describe('visible canvas scene', () => {
  it('keeps a crossing connector even with both bound targets culled', () => {
    const view = getCanvasView({ x: 0, y: 0, scale: 1 }, 600, 450)
    const scene = buildCanvasScene([box, target, crossing])
    expect(isBoxInView(box, view, null)).toBe(false)
    expect(isBoxInView(target, view, null)).toBe(false)
    expect(isConnectorInView(scene.lines.get(crossing.id)!, view, crossing.strokeWidth)).toBe(true)
    expect(scene.lines.get(crossing.id)?.start).toEqual({ x: -210, y: 120 })
    expect(scene.lines.get(crossing.id)?.end).toEqual({ x: 850, y: 120 })
    expect(isConnectorInView(scene.lines.get(crossing.id)!, { ...view, y: 400 }, crossing.strokeWidth)).toBe(false)
  })

  it('includes overscan, zoom, and objects that move into view mid-drag', () => {
    const view = getCanvasView({ x: -30, y: -60, scale: 2 }, 600, 450)
    expect(view).toEqual({ x: -33, y: -18, w: 396, h: 321 })
    expect(isBoxInView(box, view, { id: box.id, ids: new Set([box.id]), dx: 180, dy: 0 })).toBe(true)
    expect(isBoxInView({ ...box, x: 330 }, view, null)).toBe(true)
    expect(isBoxInView({ ...box, x: 370 }, view, null)).toBe(false)
  })

  it('reuses unaffected geometry and follows moved and resized anchors', () => {
    const scene = buildCanvasScene([box, target, crossing])
    const cached = scene.lines.get(crossing.id)!
    const preview = (ids: string[]) => getPreviewConnectorGeometry(crossing, cached, scene.targets,
      { id: ids[0]!, ids: new Set(ids), dx: 15, dy: 5 }, null)
    expect(preview(['other'])).toBe(cached)
    expect(preview([box.id])).toMatchObject({ start: { x: -195, y: 125 }, end: cached.end })
    expect(preview([box.id, target.id, crossing.id])).toMatchObject({ start: { x: -195, y: 125 }, end: { x: 865, y: 125 } })
    const resized = { ...box, w: 130, h: 70 }
    const resizedLine = getPreviewConnectorGeometry(crossing, cached, scene.targets, null, { id: box.id, bounds: resized })
    expect([resizedLine.start, resizedLine.end]).toEqual(getConnectorPoints(crossing, [resized, target, crossing]))
  })

  it('matches a committed frame move and retains the correct endpoints across undo and redo', () => {
    const frame: FrameObject = { ...box, id: 'frame', type: 'frame', frameId: undefined, x: -300, y: 0, w: 1300, h: 300 }
    const line = { ...crossing, frameId: frame.id }
    const original = { title: 'Frame', objects: [frame, { ...box, frameId: frame.id }, { ...target, frameId: frame.id }, line] }
    const oldScene = buildCanvasScene(original.objects)
    const before = oldScene.lines.get(line.id)!
    const ids = getMovementIds(original, [frame.id])
    const drag = { id: frame.id, ids: new Set(ids), dx: 20, dy: 50 }
    const preview = getPreviewConnectorGeometry(line, before, oldScene.targets, drag, null)
    const moved = boardHistoryReducer(createBoardHistory(original), {
      type: 'board/edited', actions: [{ type: 'objects/moved', ids, dx: 20, dy: 50 }],
    })
    const after = buildCanvasScene(moved.present.objects).lines.get(line.id)
    expect(after).toEqual(preview)
    expect(moved.present.objects[1]?.frameId).toBe(frame.id)
    const undone = boardHistoryReducer(moved, { type: 'history/undo' })
    expect(buildCanvasScene(undone.present.objects).lines.get(line.id)).toEqual(before)
    const redone = boardHistoryReducer(undone, { type: 'history/redo' })
    expect(buildCanvasScene(redone.present.objects).lines.get(line.id)).toEqual(after)
  })
})
