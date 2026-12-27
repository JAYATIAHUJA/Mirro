import { useEffect, useMemo, useRef } from 'react'
import type { Viewport } from './coordinates'
import { isBoxObject, type CanvasObject } from './model'

const W = 184
const H = 120

interface MinimapProps {
  objects: CanvasObject[]
  viewport: Viewport
  width: number
  height: number
  onNavigate: (viewport: Viewport) => void
}

/** Board overview in the style of Miro's navigator: click or drag to move the view. */
export function Minimap({ objects, viewport, width, height, onNavigate }: MinimapProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const dragging = useRef(false)
  const content = useMemo(() => {
    const boxes = objects.filter(isBoxObject)
    if (!boxes.length) return null
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
    for (const box of boxes) {
      x1 = Math.min(x1, box.x); y1 = Math.min(y1, box.y)
      x2 = Math.max(x2, box.x + box.w); y2 = Math.max(y2, box.y + box.h)
    }
    return { boxes, x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) }
  }, [objects])

  const view = { x: -viewport.x / viewport.scale, y: -viewport.y / viewport.scale, w: width / viewport.scale, h: height / viewport.scale }
  // Fit the content and the current view so the view marker never leaves the map.
  const world = content && {
    x: Math.min(content.x, view.x), y: Math.min(content.y, view.y),
    w: Math.max(content.x + content.w, view.x + view.w) - Math.min(content.x, view.x),
    h: Math.max(content.y + content.h, view.y + view.h) - Math.min(content.y, view.y),
  }
  const pad = 8
  const scale = world ? Math.min((W - pad * 2) / world.w, (H - pad * 2) / world.h) : 1
  const ox = world ? pad + (W - pad * 2 - world.w * scale) / 2 - world.x * scale : 0
  const oy = world ? pad + (H - pad * 2 - world.h * scale) / 2 - world.y * scale : 0

  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (!context || !content) return
    const ratio = window.devicePixelRatio || 1
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, W, H)
    for (const box of content.boxes) {
      context.fillStyle = box.type === 'text' ? '#8f8a9c' : box.type === 'frame' ? '#ece9f3' : box.fill
      context.globalAlpha = box.type === 'frame' ? 0.9 : 1
      context.fillRect(ox + box.x * scale, oy + box.y * scale, Math.max(1, box.w * scale), Math.max(1, box.h * scale))
    }
    context.globalAlpha = 1
  }, [content, ox, oy, scale])

  if (!content || !world) return null
  const navigate = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const wx = (event.clientX - rect.left - ox) / scale
    const wy = (event.clientY - rect.top - oy) / scale
    onNavigate({ ...viewport, x: width / 2 - wx * viewport.scale, y: height / 2 - wy * viewport.scale })
  }
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  return (
    <div aria-label="Board minimap. Click to move the view." className="editor-surface editor-minimap" role="img"
      onPointerDown={(event) => { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); navigate(event) }}
      onPointerMove={(event) => { if (dragging.current) navigate(event) }}
      onPointerUp={() => { dragging.current = false }}
      onPointerCancel={() => { dragging.current = false }}>
      <canvas height={H * ratio} ref={canvas} style={{ width: W, height: H }} width={W * ratio} />
      <span className="editor-minimap-view" style={{
        left: ox + view.x * scale, top: oy + view.y * scale, width: view.w * scale, height: view.h * scale,
      }} />
    </div>
  )
}
