import { canvasSize } from '../canvas-size.ts'
import { elementForKind, fusionMagic, type BaseElement, type FusionElement } from '../magic/definitions.ts'
import type { AnalysisResult } from '../recognition/protocol.ts'
import { paintInk } from './paint.ts'
import type { Sheet, Stroke } from './sheet.ts'

const colors = {
  fire: { tint: '#ae4b3680', halo: '#ff7336b0' },
  water: { tint: '#479bba88', halo: '#62d9f7ae' },
  wind: { tint: '#73974790', halo: '#a5d671bc' },
  earth: { tint: '#a47a3188', halo: '#f4bd50bd' },
} satisfies Record<BaseElement, { tint: string; halo: string }>

type Glow = {
  strokes: Stroke[]
  dependsOn: Stroke[]
} & ({ kind: 'mark'; element: BaseElement } | { kind: 'border' | 'aura'; element: FusionElement })

export function setupElementGlow(bed: HTMLElement) {
  let sheet: Sheet | undefined
  let ink: Glow[] = []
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
    for (const glow of ink) {
      if (glow.kind === 'mark') {
        for (const stroke of glow.strokes) paintInk(ctx, sheet, viewport, stroke.points, 0, true, colors[glow.element])
        continue
      }
      const hues = fusionMagic[glow.element].glow
      for (const [i, hue] of [...hues].reverse().entries()) {
        const width = (glow.kind === 'border' ? 6 : 12) - i * 3
        for (const stroke of glow.strokes) paintInk(ctx, sheet, viewport, stroke.points, 0, true,
          { tint: `${hue}28`, halo: `${hue}bc`, width, blur: 13 })
      }
    }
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
    let updated = next === sheet
      ? ink.filter(item => [...item.strokes, ...item.dependsOn].every(stroke => strokes.get(stroke.id) === stroke))
      : []
    const removed = updated.length < ink.length
    if (result && next) {
      const byShape = new Map(result.shapes.map(shape => [shape.id, shape.strokeIds.map(id => strokes.get(id)!)]))
      const marks = result.shapes.flatMap<Glow>(shape => {
        const element = elementForKind(shape.kind)
        return element ? [{ strokes: byShape.get(shape.id)!, element, kind: 'mark', dependsOn: [] }] : []
      })
      const auras = result.magic.fusionDecisions.flatMap<Glow>(decision => {
        if (!decision.fusedElement) return []
        const dependsOn = decision.shapeIds.flatMap(id => byShape.get(id)!)
        const border = decision.commonBorderIds.length > 0
        return [{ strokes: border ? decision.commonBorderIds.flatMap(id => byShape.get(id)!) : dependsOn,
          element: decision.fusedElement, kind: border ? 'border' : 'aura', dependsOn }]
      })
      updated = [...auras, ...marks]
    }
    const sameStrokes = (a: Stroke[], b: Stroke[]) => a.length === b.length && a.every((stroke, i) => stroke === b[i])
    const changed = next !== sheet || ink.length !== updated.length ||
      updated.some((item, i) => item.element !== ink[i].element || item.kind !== ink[i].kind ||
        !sameStrokes(item.strokes, ink[i].strokes) || !sameStrokes(item.dependsOn, ink[i].dependsOn))
    sheet = next
    if (!changed) return
    ink = updated
    paint(fade && !removed)
  }
}
