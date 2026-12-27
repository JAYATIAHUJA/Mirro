import { buildCanvasScene } from './canvasScene'
import type { CanvasObject } from './model'

const esc = (value: string) => [...value].filter(char => {
  const code = char.codePointAt(0)!
  return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xd7ff)
    || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000
}).join('')
  .replace(/[&<>"']/g, part => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[part]!)
const color = (value: string, fallback = '#28272e') => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback

function wrap(text: string, width: number) {
  return text.split(/\r?\n/).flatMap(line => {
    const chunks: string[] = []
    const chars = [...line]
    while (chars.length > width) {
      const lastSpace = chars.lastIndexOf(' ', width)
      chunks.push(chars.splice(0, lastSpace > 0 ? lastSpace : width).join(''))
      if (chars[0] === ' ') chars.shift()
    }
    chunks.push(chars.join(''))
    return chunks
  })
}

export function boardSvg(objects: CanvasObject[], title: string) {
  const scene = buildCanvasScene(objects)
  const bounds = objects.map(object => object.type === 'connector' ? scene.lines.get(object.id)!.bounds : object)
  const x = (bounds.length ? Math.min(...bounds.map(b => b.x)) : 0) - 32
  const y = (bounds.length ? Math.min(...bounds.map(b => b.y)) : 0) - 32
  const w = bounds.length ? Math.max(...bounds.map(b => b.x + b.w)) - x + 32 : 640
  const h = bounds.length ? Math.max(...bounds.map(b => b.y + b.h)) - y + 32 : 400
  const scale = Math.min(1, 4096 / Math.max(w, h))
  const width = Math.max(1, Math.ceil(w * scale)), height = Math.max(1, Math.ceil(h * scale))
  const content = [...scene.frames, ...scene.content].map((object, i) => {
    if (object.type === 'connector') {
      const { start: a, end: b } = scene.lines.get(object.id)!
      const stroke = color(object.stroke)
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      const arrow = object.arrowHead === 'end' && length > 0
        ? `<path d="M-10 -4 L0 0 L-10 4 Z" fill="${stroke}" transform="translate(${b.x} ${b.y}) rotate(${Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI})"/>` : ''
      const label = object.text ? `<text x="${(a.x + b.x) / 2}" y="${(a.y + b.y) / 2 - 7}" text-anchor="middle" fill="${stroke}" font-size="14" style="paint-order:stroke;stroke:white;stroke-width:3">${esc(object.text)}</text>` : ''
      return `<g><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="${object.strokeWidth}"/>${arrow}${label}</g>`
    }
    const { x, y, w, h } = object
    const style = object.type !== 'text'
      ? `fill="${color(object.fill, '#fffefa')}" stroke="${color(object.stroke)}" stroke-width="${object.strokeWidth}"` : ''
    const box = object.type === 'ellipse' ? `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${style}/>`
      : object.type !== 'text' ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" ${style}/>` : ''
    const fs = Math.max(1, object.fontSize), lineHeight = fs * 1.25
    const textHeight = object.type === 'frame' ? Math.min(34, h) : h
    const anchor = object.textAlign === 'right' ? 'end' : object.textAlign === 'center' ? 'middle' : 'start'
    const tx = anchor === 'middle' ? x + w / 2 : anchor === 'end' ? x + w - 10 : x + 10
    const lines = wrap(object.text, Math.max(1, Math.floor((w - 20) / (fs * .62))))
      .slice(0, Math.ceil(textHeight / lineHeight))
    return `<g>${box}<clipPath id="clip${i}"><rect x="${x}" y="${y}" width="${w}" height="${textHeight}"/></clipPath>` +
      `<g clip-path="url(#clip${i})"><text fill="${color(object.textColor)}" font-size="${fs}" text-anchor="${anchor}">` +
      lines.map((line, n) => `<tspan x="${tx}" y="${y + 8 + fs + n * lineHeight}">${esc(line)}</tspan>`).join('') + '</text></g></g>'
  }).join('')
  return { width, height, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${w} ${h}" font-family="sans-serif"><title>${esc(title)}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>${content}</svg>` }
}

export async function exportBoard(objects: CanvasObject[], title: string, format: 'svg' | 'png' | 'pdf') {
  const { svg, width, height } = boardSvg(objects, title)
  const data = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const safeName = [...title.trim().replace(/[<>:"/\\|?*]/g, '-')].map(char => char.charCodeAt(0) < 32 ? '-' : char).join('')
  const name = (safeName.slice(0, 80) || 'Mirro board') + `.${format}`
  const url = URL.createObjectURL(data)
  let download = url
  try {
    if (format !== 'svg') {
      const image = new Image()
      image.src = url
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas export is unavailable.')
      context.drawImage(image, 0, 0)
      if (format === 'pdf') {
        const { jsPDF } = await import('jspdf')
        const document = new jsPDF({ unit: 'pt', format: [width, height], orientation: width > height ? 'landscape' : 'portrait' })
        document.addImage(canvas.toDataURL('image/jpeg', .92), 'JPEG', 0, 0, width, height)
        download = URL.createObjectURL(document.output('blob'))
      } else {
        const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
          if (blob) resolve(blob); else reject(new Error('PNG export is unavailable.'))
        }, 'image/png'))
        download = URL.createObjectURL(png)
      }
    }
    const link = document.createElement('a')
    link.href = download
    link.download = name
    link.click()
  } finally {
    if (download !== url) URL.revokeObjectURL(url)
    setTimeout(() => URL.revokeObjectURL(download), 1000)
  }
}
