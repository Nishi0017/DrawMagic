import { canvasSize } from '../canvas-size.ts'
import type { Element } from '../magic/definitions.ts'
import type { AnalysisResult } from '../recognition/protocol.ts'
import { paintInk } from './paint.ts'
import type { Sheet, Stroke } from './sheet.ts'

const colors = {
  fire: { tint: '#ae4b3680', halo: '#ff7336b0' },
  water: { tint: '#479bba88', halo: '#62d9f7ae' },
  wind: { tint: '#73974790', halo: '#a5d671bc' },
  earth: { tint: '#a47a3188', halo: '#f4bd50bd' },
} satisfies Record<Exclude<Element, 'neutral'>, { tint: string; halo: string }>

type ColoredStroke = { stroke: Stroke; element: keyof typeof colors }

export function setupElementGlow(bed: HTMLElement) {
  let sheet: Sheet | undefined
  let ink: ColoredStroke[] = []
  let current: HTMLCanvasElement | undefined
  let fading: HTMLCanvasElement | undefined

  function paint(fade: boolean) {
    fading?.remove()
    fading = undefined
    if (current) {
      if (fade) {
        const previous = current
        fading = previous
        previous.classList.remove('is-visible')
        setTimeout(() => previous.remove(), 220)
      } else current.remove()
      current = undefined
    }
    if (!sheet || !ink.length) return
    const viewport = { width: bed.clientWidth, height: bed.clientHeight }
    if (!viewport.width || !viewport.height) return
    const pixels = canvasSize(viewport.width, viewport.height, devicePixelRatio)
    const layer = document.createElement('canvas')
    layer.className = 'element-glow'
    layer.setAttribute('aria-hidden', 'true')
    layer.width = pixels.width
    layer.height = pixels.height
    const ctx = layer.getContext('2d')!
    ctx.scale(pixels.width / viewport.width, pixels.height / viewport.height)
    for (const { stroke, element } of ink) paintInk(ctx, sheet, viewport, stroke.points, 0, true, colors[element])
    current = layer
    bed.append(layer)
    if (fade) requestAnimationFrame(() => requestAnimationFrame(() => {
      if (current === layer) layer.classList.add('is-visible')
    }))
    else layer.classList.add('is-visible')
  }

  new ResizeObserver(() => paint(false)).observe(bed)

  return (next: Sheet | undefined, result: AnalysisResult | undefined, fade = true) => {
    const strokes = new Map(next?.strokes.map(stroke => [stroke.id, stroke]))
    let updated = next === sheet ? ink.filter(item => strokes.get(item.stroke.id) === item.stroke) : []
    if (result && next) {
      const marks = new Map(result.shapes.map(shape => [shape.id, shape.strokeIds]))
      updated = result.magic.spells.flatMap(({ element, reason }) => {
        if (element === 'neutral') return []
        return (marks.get(reason.markId) ?? []).flatMap(id => {
          const stroke = strokes.get(id)
          return stroke ? [{ stroke, element }] : []
        })
      })
    }
    const changed = next !== sheet || ink.length !== updated.length ||
      updated.some((item, i) => item.stroke !== ink[i].stroke || item.element !== ink[i].element)
    sheet = next
    if (!changed) return
    ink = updated
    paint(fade)
  }
}
