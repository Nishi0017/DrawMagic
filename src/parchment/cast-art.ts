import { palette } from '../casting/settings.ts'
import type { Cast } from '../magic/analysis-queue.ts'
import { elementForKind, type Element } from '../magic/definitions.ts'
import { paintInk } from './paint.ts'
import { fitSheet, type Sheet, type Size } from './sheet.ts'

export function castStrength(cast: Cast) {
  const power = cast.analysis?.magic.spells.reduce((sum, spell) =>
    sum + (spell.combat.activation.success ? spell.combat.finalPower : 0), 0) ?? 0
  return Math.min(1, power / 110 * .66 + (cast.analysis?.evaluation.complexity ?? 0) / 100 * .34)
}

export function createCastArt(overlay: HTMLCanvasElement, skin: HTMLCanvasElement, sheet: Sheet, size: Size, random: () => number) {
  const ctx = overlay.getContext('2d')!
  const fit = fitSheet(sheet, size)
  const { width, height } = size
  const grid = { columns: 22, rows: 20 }
  const cellW = width / grid.columns, cellH = height / grid.rows
  const cells = Array.from({ length: grid.columns * grid.rows }, (_, i) => {
    const col = i % grid.columns, row = Math.floor(i / grid.columns)
    const edge = Math.min(col, row, grid.columns - 1 - col, grid.rows - 1 - row)
    return { x: col * cellW, y: row * cellH, at: (edge + random() * 1.65) / (grid.rows / 2 + .65), spark: random() }
  })
  const count = sheet.strokes.reduce((total, stroke) => total + stroke.points.length, 0)
  const sparks = Array.from({ length: Math.min(40, count) }, (_, i) => {
    let index = Math.min(count - 1, Math.floor((i + random()) * count / Math.min(40, count)))
    const stroke = sheet.strokes.find(stroke => {
      if (index < stroke.points.length) return true
      index -= stroke.points.length
      return false
    })!
    const point = stroke.points[index]
    return {
      id: stroke.id, x: fit.x + point.x * fit.scale, y: fit.y + point.y * fit.scale,
      dx: (random() - .5) * 94, dy: -14 - random() * 48, seed: random(),
    }
  })
  const from = new Map<number, Element>()
  const to = new Map<number, Element>()
  const unlit = new Set<number>()

  function bitmap(colors?: ReadonlyMap<number, Element>, strength = 0) {
    const image = document.createElement('canvas')
    // At rest the projection is only 35% of the paper width.
    const scale = Math.min(1, 560 / Math.max(width, height))
    image.width = Math.max(1, Math.ceil(width * scale))
    image.height = Math.max(1, Math.ceil(height * scale))
    const ink = image.getContext('2d')!
    ink.setTransform(image.width / width, 0, 0, image.height / height, 0, 0)
    for (const stroke of sheet.strokes) {
      const element = colors?.get(stroke.id)
      if (colors && !element && unlit.has(stroke.id)) continue
      const color = palette[element ?? 'neutral']
      paintInk(ink, sheet, size, stroke.points, 0, true,
        colors ? { tint: color.hue, halo: color.hue, width: 7 + strength * 5, blur: 13 + strength * 13 } : false)
      if (colors) paintInk(ink, sheet, size, stroke.points, 0, true,
        { tint: color.light, halo: color.hue, width: 3.8 + strength * 1.5, blur: 9 + strength * 5 })
    }
    return image
  }

  const ink = bitmap()
  let initial = bitmap(from)
  let charged = initial
  let strength = 0
  let primary: Element = 'neutral'
  let focus = { x: .5, y: .5 }

  function resolve(cast: Cast) {
    const input = new Map(cast.analysis?.shapes.flatMap(shape => {
      const element = elementForKind(shape.kind)
      return element ? shape.strokeIds.map(id => [id, element] as const) : []
    }))
    const spells = cast.analysis?.magic.spells ?? []
    strength = castStrength(cast)
    const successful = spells.filter(spell => spell.combat.activation.success)
    primary = successful[0]?.element ?? 'neutral'
    if (successful.length === 1 && spells.length === 1) {
      const spell = successful[0]
      const ids = spell.fusion?.shapeIds ?? spell.evolution?.sourceShapeIds ?? [spell.reason.markId]
      const marks = cast.analysis?.shapes.filter(shape => ids.includes(shape.id)) ?? []
      if (marks.length) {
        const center = marks.reduce((sum, shape) =>
          ({ x: sum.x + shape.center.x, y: sum.y + shape.center.y }), { x: 0, y: 0 })
        focus = {
          x: (fit.x + center.x / marks.length * fit.scale) / width,
          y: (fit.y + center.y / marks.length * fit.scale) / height,
        }
      }
    }
    for (const spell of spells) {
      for (const id of spell.usedStrokeIds) {
        if (!spell.combat.activation.success) unlit.add(id)
        else if (!to.has(id)) {
          from.set(id, spell.fusion ? input.get(id) ?? spell.element : spell.element)
          to.set(id, spell.element)
        }
      }
    }
    initial = bitmap(from, strength)
    charged = spells.some(spell => spell.fusion) ? bitmap(to, strength) : initial
  }

  function begin() {
    ctx.setTransform(overlay.width / width, 0, 0, overlay.height / height, 0, 0)
    ctx.clearRect(0, 0, width, height)
  }

  return {
    resolve,
    get focus() { return focus },
    dissolve(progress: number, reduced: boolean) {
      begin()
      ctx.drawImage(skin, 0, 0, width, height)
      ctx.globalCompositeOperation = 'destination-out'
      ctx.beginPath()
      for (const cell of cells) {
        if (progress >= cell.at) ctx.rect(cell.x, cell.y, cellW + .18, cellH + .18)
      }
      ctx.fill()
      ctx.globalCompositeOperation = 'source-over'
      ctx.drawImage(ink, 0, 0, width, height)
      if (!reduced) {
        ctx.fillStyle = '#ffe4ab'
        for (const cell of cells) {
          const age = (progress - cell.at) * 7
          if (age < 0 || age >= 1 || cell.spark < .60) continue
          ctx.globalAlpha = (1 - age) * .9
          ctx.fillRect(cell.x + cellW * .5, cell.y + cellH * .5 - age * 22, 2 + cell.spark * 4, 3)
        }
      }
      ctx.globalAlpha = 1
    },
    floating(progress: number, elapsed: number, reduced: boolean, exit = 0, failed = false) {
      begin()
      const alpha = (1 - exit) ** 1.25
      const blend = initial === charged ? 0 : Math.max(0, Math.min(1, (progress - .18) / .72))
      ctx.globalAlpha = alpha * .85
      ctx.drawImage(ink, 0, 0, width, height)
      if (!failed) {
        const light = (.68 + progress * .26) * alpha
        ctx.globalAlpha = light * (1 - blend)
        ctx.drawImage(initial, 0, 0, width, height)
        if (blend) {
          ctx.globalAlpha = light * blend
          ctx.drawImage(charged, 0, 0, width, height)
        }
        if (exit > 0 && exit < .46) {
          const flash = 1 - exit / .46
          ctx.globalAlpha = flash * (.12 + strength * .24) * (reduced ? .52 : 1)
          ctx.drawImage(charged, 0, 0, width, height)
        }
        if (!reduced) {
          const limit = Math.ceil(8 + strength * 32)
          for (let i = 0; i < Math.min(sparks.length, limit); i++) {
            const spark = sparks[i]
            if (unlit.has(spark.id) && !to.has(spark.id)) continue
            const t = exit || ((elapsed * .0024 + spark.seed) % 1)
            const offset = exit ? t * (1 + strength) : (1 - t) * (.45 + progress * .48)
            ctx.fillStyle = palette[(blend > .5 ? to : from).get(spark.id) ?? primary].light
            ctx.globalAlpha = (exit ? 1 - t : Math.sin(Math.PI * t)) * (.36 + progress * .40)
            ctx.fillRect(spark.x + spark.dx * offset, spark.y + spark.dy * offset, 2 + spark.seed * 3, 2 + spark.seed * 3)
          }
        }
      }
      ctx.globalAlpha = 1
    },
  }
}
