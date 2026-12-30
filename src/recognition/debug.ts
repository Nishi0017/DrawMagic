import { canvasSize } from '../canvas-size.ts'
import { fitSheet, type Sheet } from '../parchment/sheet.ts'
import type { Shape } from './recognize.ts'
import type { ShapeKind } from './classify.ts'

const names: Record<ShapeKind, string> = {
  dot: '点', line: '直線', circle: '円', ellipse: '楕円',
  'triangle-up': '上向き三角形', 'triangle-down': '下向き三角形',
  quadrilateral: '四角形', diamond: 'ひし形', pentagon: '五角形', hexagon: '六角形',
  star: '星形', wave: '波線', spiral: '渦巻き', lightning: '稲妻形', unknown: '未知図形',
}
const colors = ['#5723b2', '#006479', '#a02b43', '#43621d', '#7a4204', '#1351a4']

function color(shape: Shape) {
  return shape.kind === 'unknown' ? '#544853' : colors[shape.order % colors.length]
}

export function setupRecognitionDebug(game: HTMLElement) {
  const toggle = game.querySelector<HTMLButtonElement>('#analysis-toggle')!
  const area = game.querySelector<HTMLElement>('#analysis')!
  const list = area.querySelector<HTMLOListElement>('ol')!
  const status = area.querySelector<HTMLElement>('#analysis-status')!
  const save = area.querySelector<HTMLButtonElement>('#analysis-export')!
  const overlay = game.querySelector<HTMLCanvasElement>('#analysis-overlay')!
  const ctx = overlay.getContext('2d')!
  let worker: Worker | undefined
  try {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  } catch {
    // The parchment still works if the browser or site blocks workers.
  }
  let revision = 0
  let sheet: Sheet | undefined
  let shapes: Shape[] = []
  let state: 'ready' | 'pending' | 'error' = worker ? 'ready' : 'error'
  let analysisMs = 0

  function redraw() {
    if (overlay.hidden) return
    const { clientWidth: width, clientHeight: height } = overlay
    if (!width || !height) return
    const pixels = canvasSize(width, height, devicePixelRatio)
    if (overlay.width !== pixels.width) overlay.width = pixels.width
    if (overlay.height !== pixels.height) overlay.height = pixels.height
    ctx.setTransform(pixels.width / width, 0, 0, pixels.height / height, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (!sheet || !shapes.length) return
    const fit = fitSheet(sheet, { width, height })
    const strokes = new Map(sheet.strokes.map(stroke => [stroke.id, stroke]))
    const x = (value: number) => fit.x + value * fit.scale
    const y = (value: number) => fit.y + value * fit.scale

    for (const shape of shapes) {
      const box = shape.bounds
      ctx.strokeStyle = ctx.fillStyle = color(shape)
      ctx.lineWidth = 1
      ctx.setLineDash(shape.kind === 'unknown' ? [2, 3] : [5, 3])
      ctx.strokeRect(x(box.minX) - 4, y(box.minY) - 4, shape.size.width * fit.scale + 8, shape.size.height * fit.scale + 8)
      ctx.setLineDash([])
      ctx.lineWidth = 2.2
      ctx.globalAlpha = 0.65
      for (const id of shape.strokeIds) {
        const points = strokes.get(id)!.points
        ctx.beginPath()
        ctx.moveTo(x(points[0].x), y(points[0].y))
        for (const point of points.slice(1)) ctx.lineTo(x(point.x), y(point.y))
        ctx.stroke()
      }
      ctx.globalAlpha = 1
      for (const vertex of shape.vertices) {
        ctx.beginPath()
        ctx.arc(x(vertex.x), y(vertex.y), 3.2, 0, Math.PI * 2)
        ctx.fillStyle = '#fff5d8'
        ctx.fill()
        ctx.stroke()
      }
      ctx.fillStyle = color(shape)
      ctx.fillRect(x(shape.center.x) - 2, y(shape.center.y) - 2, 4, 4)
      ctx.font = 'bold 12px system-ui'
      ctx.fillText(String(shape.order + 1), Math.min(width - 18, x(box.minX) + 2), Math.max(14, y(box.minY) - 8))
    }
  }

  function render() {
    if (area.hidden) return
    save.disabled = !sheet?.strokes.length || state !== 'ready'
    status.textContent = state === 'error' ? '解析を実行できませんでした。'
      : state === 'pending' ? '解析中…' : shapes.length ? '' : '羊皮紙に図形を描くと、ここに結果が表示されます。'
    list.replaceChildren(...shapes.map(shape => {
      const row = document.createElement('li')
      const title = document.createElement('strong')
      const badge = document.createElement('span')
      badge.className = 'analysis-badge'
      badge.style.backgroundColor = color(shape)
      badge.textContent = String(shape.order + 1)
      title.append(badge, names[shape.kind])
      const scores = document.createElement('span')
      scores.className = 'analysis-scores'
      const percent = (score: number) => `${Math.round(score * 100)}%`
      const confidence = shape.kind === 'unknown' ? '—' : percent(shape.confidence)
      const precision = shape.precision === null ? '—' : percent(shape.precision)
      scores.textContent = `信頼度 ${confidence}　暫定精度 ${precision}`
      row.dataset.kind = shape.kind
      row.append(title, scores)
      return row
    }))
    redraw()
  }

  if (worker) worker.onmessage = ({ data }: MessageEvent<{ revision: number; shapes: Shape[]; analysisMs: number }>) => {
    if (data.revision !== revision) return
    shapes = data.shapes
    analysisMs = data.analysisMs
    state = 'ready'
    render()
  }
  if (worker) worker.onerror = () => {
    worker?.terminate()
    worker = undefined
    state = 'error'
    render()
  }
  toggle.addEventListener('click', () => {
    area.hidden = !area.hidden
    overlay.hidden = area.hidden
    toggle.setAttribute('aria-pressed', String(!area.hidden))
    render()
  })
  save.addEventListener('click', () => {
    if (!sheet?.strokes.length || state !== 'ready') return
    const blob = new Blob([JSON.stringify({ schemaVersion: 1, sheet, shapes, analysisMs }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'drawmagic-shapes.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  new ResizeObserver(redraw).observe(overlay)

  return (updated?: Sheet) => {
    revision++
    sheet = updated
    shapes = []
    state = !worker ? 'error' : sheet?.strokes.length ? 'pending' : 'ready'
    if (state === 'pending') {
      const current = revision
      // Yield past the ink commit; recognition itself runs off the UI thread.
      setTimeout(() => {
        if (current === revision) worker?.postMessage({ revision, sheet })
      }, 0)
    }
    render()
  }
}
