import { canvasSize } from '../canvas-size.ts'
import { elementForKind, fusionMagic, type BaseElement, type FusionElement } from '../magic/definitions.ts'
import type { AnalysisResult } from '../recognition/protocol.ts'
import { paintInk } from './paint.ts'
import type { Point } from '../recognition/geometry.ts'
import { fitSheet, type Sheet, type Stroke } from './sheet.ts'

const radiance: Record<BaseElement, string> = { fire: '#ff7035', water: '#41c9fa', wind: '#78d851', earth: '#efb449' }

const colors = {
  fire: { tint: '#ae4b3680', halo: '#ff7336b0' },
  water: { tint: '#479bba88', halo: '#62d9f7ae' },
  wind: { tint: '#73974790', halo: '#a5d671bc' },
  earth: { tint: '#a47a3188', halo: '#f4bd50bd' },
} satisfies Record<BaseElement, { tint: string; halo: string }>

type GlowStrokes = {
  strokes: Stroke[]
  dependsOn: Stroke[]
}
type Progress = {
  kind: 'evolution' | 'concentration'
  element: BaseElement
  stage: number
  center: Point
  radius: number
}
type Glow = GlowStrokes & ({ kind: 'mark'; element: BaseElement } | { kind: 'border' | 'aura'; element: FusionElement } | Progress)
type AdvancedGlow = GlowStrokes & Progress

export function setupElementGlow(bed: HTMLElement) {
  let sheet: Sheet | undefined
  let ink: Glow[] = []
  let current: HTMLCanvasElement | undefined
  let fading: HTMLCanvasElement | undefined
  let previous: AdvancedGlow[] = []
  let sparks: { glow: AdvancedGlow; started: number }[] = []
  let sparkLayer: HTMLCanvasElement | undefined
  let frame = 0
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')

  function paintSparks(now: number) {
    frame = 0
    sparks = sparks.filter(item => now - item.started < 460)
    const width = bed.clientWidth, height = bed.clientHeight
    if (!sparks.length || !sheet || !width || !height || reduced.matches) {
      sparkLayer?.remove()
      sparkLayer = undefined
      sparks = []
      return
    }
    if (!sparkLayer) {
      sparkLayer = document.createElement('canvas')
      sparkLayer.className = 'element-glow is-visible'
      sparkLayer.setAttribute('aria-hidden', 'true')
      bed.append(sparkLayer)
    }
    const pixels = canvasSize(width, height, devicePixelRatio)
    if (sparkLayer.width !== pixels.width || sparkLayer.height !== pixels.height) {
      sparkLayer.width = pixels.width
      sparkLayer.height = pixels.height
    }
    const ctx = sparkLayer.getContext('2d')!
    ctx.setTransform(pixels.width / width, 0, 0, pixels.height / height, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const fit = fitSheet(sheet, { width, height })
    for (const { glow, started } of sparks) {
      const t = Math.max(0, (now - started) / 460)
      const travel = glow.kind === 'concentration' ? 1 - t : .32 + t * .76
      ctx.fillStyle = radiance[glow.element]
      ctx.globalAlpha = .75 * Math.sin(Math.PI * t)
      for (let i = 0; i < (glow.stage === 3 ? 13 : 8); i++) {
        const angle = i * 2.4 + t * .55
        const distance = glow.radius * fit.scale * travel * (.55 + i % 4 * .17)
        const x = fit.x + glow.center.x * fit.scale + Math.cos(angle) * distance
        const y = fit.y + glow.center.y * fit.scale + Math.sin(angle) * distance
        ctx.beginPath()
        ctx.arc(x, y, 1.3 + i % 3 * .4, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    frame = requestAnimationFrame(paintSparks)
  }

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
      if (glow.kind === 'evolution' || glow.kind === 'concentration') {
        const hue = radiance[glow.element]
        if (glow.kind === 'evolution') {
          for (const stroke of glow.strokes) paintInk(ctx, sheet, viewport, stroke.points, 0, true, {
            tint: hue + (glow.stage === 3 ? '50' : '34'), halo: hue + 'd0',
            width: glow.stage === 3 ? 15 : 8, blur: glow.stage === 3 ? 17 : 10,
          })
        } else {
          const fit = fitSheet(sheet, viewport)
          const x = fit.x + glow.center.x * fit.scale, y = fit.y + glow.center.y * fit.scale
          const radius = glow.radius * fit.scale
          const field = ctx.createRadialGradient(x, y, 0, x, y, radius)
          field.addColorStop(0, hue + '87')
          field.addColorStop(.32, hue + '39')
          field.addColorStop(1, hue + '00')
          ctx.fillStyle = field
          ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
        }
        continue
      }
      const hues = fusionMagic[glow.element as FusionElement].glow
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
    if (next !== sheet) {
      previous = []
      sparks = []
    } else {
      sparks = sparks.filter(item => item.glow.strokes.every(stroke => strokes.get(stroke.id) === stroke))
    }
    if (!sparks.length && sparkLayer) {
      sparkLayer.remove()
      sparkLayer = undefined
      cancelAnimationFrame(frame)
      frame = 0
    }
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
      const shapes = new Map(result.shapes.map(shape => [shape.id, shape]))
      const progress = result.magic.evolutionDecisions.flatMap<AdvancedGlow>(decision => {
        if (decision.result === 'independent') return []
        const members = decision.sourceShapeIds.map(id => shapes.get(id)!)
        const focus = decision.concentration ? members.slice(1) : members
        const center = {
          x: focus.reduce((sum, shape) => sum + shape.center.x, 0) / focus.length,
          y: focus.reduce((sum, shape) => sum + shape.center.y, 0) / focus.length,
        }
        const radius = Math.max(...members.map(shape => Math.max(shape.size.width, shape.size.height))) * .47
        return [{ strokes: members.flatMap(shape => byShape.get(shape.id)!), dependsOn: [], element: decision.baseElement,
          kind: decision.result, stage: decision.stage, center, radius }]
      })
      sparks = sparks.filter(item => progress.some(glow => glow.kind === item.glow.kind &&
        glow.stage === item.glow.stage && glow.strokes.length === item.glow.strokes.length &&
        glow.strokes.every(stroke => item.glow.strokes.includes(stroke))))
      if (!reduced.matches) {
        for (const glow of progress) {
          if (previous.some(item => item.kind === glow.kind && item.stage >= glow.stage &&
              item.strokes.some(stroke => glow.strokes.includes(stroke)))) continue
          if (sparks.length < 5) sparks.push({ glow, started: performance.now() })
        }
        if (sparks.length && !frame) frame = requestAnimationFrame(paintSparks)
      }
      previous = progress
      updated = [...auras, ...progress, ...marks]
    }
    const sameStrokes = (a: Stroke[], b: Stroke[]) => a.length === b.length && a.every((stroke, i) => stroke === b[i])
    const changed = next !== sheet || ink.length !== updated.length ||
      updated.some((item, i) => item.element !== ink[i].element || item.kind !== ink[i].kind ||
        ('stage' in item ? item.stage : 0) !== ('stage' in ink[i] ? (ink[i] as AdvancedGlow).stage : 0) ||
        !sameStrokes(item.strokes, ink[i].strokes) || !sameStrokes(item.dependsOn, ink[i].dependsOn))
    sheet = next
    if (!changed) return
    ink = updated
    paint(fade && !removed)
  }
}
