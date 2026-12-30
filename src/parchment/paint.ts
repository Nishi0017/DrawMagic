import { fitSheet, type InkPoint, type Sheet, type Size } from './sheet.ts'

export function makeGrain() {
  const tile = document.createElement('canvas')
  tile.width = tile.height = 96
  const ctx = tile.getContext('2d')!
  const pixels = ctx.createImageData(96, 96)
  let seed = 71
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const light = seed >>> 24
    pixels.data[i] = light > 128 ? 255 : 81
    pixels.data[i + 1] = light > 128 ? 239 : 45
    pixels.data[i + 2] = light > 128 ? 198 : 20
    pixels.data[i + 3] = Math.abs(light - 128) / 8
  }
  ctx.putImageData(pixels, 0, 0)
  return tile
}

export function paintPaper(ctx: CanvasRenderingContext2D, { width, height }: Size, grain: HTMLCanvasElement) {
  const base = ctx.createRadialGradient(width * 0.48, height * 0.43, 0, width * 0.48, height * 0.43, Math.max(width, height) * 0.72)
  base.addColorStop(0, '#fff0cd')
  base.addColorStop(0.7, '#e7c898')
  base.addColorStop(1, '#ad7545')
  ctx.fillStyle = base
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = ctx.createPattern(grain, 'repeat')!
  ctx.fillRect(0, 0, width, height)

  ctx.strokeStyle = '#89572965'
  ctx.lineWidth = 1
  ctx.strokeRect(5.5, 5.5, width - 11, height - 11)
  ctx.strokeStyle = '#fff2cd84'
  ctx.strokeRect(8.5, 8.5, width - 17, height - 17)

  ctx.fillStyle = '#885b367c'
  for (const x of [13, width - 13]) {
    for (const y of [13, height - 13]) {
      ctx.beginPath()
      ctx.moveTo(x, y - 4)
      ctx.lineTo(x + 3, y)
      ctx.lineTo(x, y + 4)
      ctx.lineTo(x - 3, y)
      ctx.fill()
    }
  }
}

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
