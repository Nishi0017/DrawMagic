import { fitSheet, type InkPoint, type Sheet, type Size } from './sheet.ts'

export function paintInk(ctx: CanvasRenderingContext2D, sheet: Sheet, viewport: Size, points: InkPoint[], start: number, finish = true, light: boolean | { tint: string; halo: string; width?: number; blur?: number } = false) {
  const fit = fitSheet(sheet, viewport)
  ctx.save()
  ctx.translate(fit.x, fit.y)
  ctx.scale(fit.scale, fit.scale)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = typeof light === 'object' ? light.width ?? 2.65 : 2.65
  ctx.strokeStyle = ctx.fillStyle = typeof light === 'object' ? light.tint : light ? '#fbd6ff' : '#3f204a'
  ctx.shadowColor = typeof light === 'object' ? light.halo : light ? '#bd59fa' : '#a347b386'
  ctx.shadowBlur = typeof light === 'object' ? light.blur ?? 7 : light ? 12 : 4

  // Midpoints join consecutive quadratics while the original samples stay intact.
  ctx.beginPath()
  for (let i = Math.max(2, start); i < points.length; i++) {
    const a = points[i - 2]
    const b = points[i - 1]
    const c = points[i]
    if (i === Math.max(2, start)) {
      ctx.moveTo(i === 2 ? a.x : (a.x + b.x) / 2, i === 2 ? a.y : (a.y + b.y) / 2)
    }
    ctx.quadraticCurveTo(b.x, b.y, (b.x + c.x) / 2, (b.y + c.y) / 2)
  }
  ctx.stroke()

  if (start === 0) {
    ctx.beginPath()
    ctx.arc(points[0].x, points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
  }
  if (finish && points.length >= 2) {
    const previous = points[points.length - 2]
    const last = points[points.length - 1]
    ctx.beginPath()
    const tailStart = points.length === 2 ? previous : {
      x: (previous.x + last.x) / 2,
      y: (previous.y + last.y) / 2,
    }
    ctx.moveTo(tailStart.x, tailStart.y)
    ctx.lineTo(last.x, last.y)
    ctx.stroke()
  }
  ctx.restore()
}
