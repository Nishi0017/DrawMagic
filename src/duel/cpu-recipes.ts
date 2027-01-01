import type { BaseElement, Element } from '../magic/definitions.ts'
import type { Sheet } from '../parchment/sheet.ts'
import { bounds, mix, type Point } from '../recognition/geometry.ts'

export const cpuSettings = {
  firstWait: 3,
  wait: [2, 4],
  preparation: .36,
  charge: .24,
  release: .30,
  failure: .38,
  analysisTimeout: 2,
  drawingSpeed: 1,
  display: { width: 3.75, x: 1.48, y: 1.63, z: 1.46 },
  distortion: { offset: 2, rotation: .022, scale: .017, shear: .014, wobble: .52 },
} as const

export interface CpuRecipe<E extends Element = Element> {
  name: string
  weight: number
  seconds: number
  expected: E
  rings: number
  shots: number
  strokes: readonly { points: readonly Point[]; element: BaseElement | 'neutral' }[]
}

const p = (x: number, y: number) => ({ x, y })
const samples = (count: number, point: (t: number) => Point) =>
  Array.from({ length: count + 1 }, (_, i) => point(i / count))
const loop = (corners: Point[]) => [
  ...corners.flatMap((point, i) => samples(16, t => mix(point, corners[(i + 1) % corners.length], t)).slice(0, -1)),
  corners[0],
]
const ring = (x: number, y: number, radius: number) =>
  samples(64, t => p(x + radius * Math.cos(t * Math.PI * 2), y + radius * Math.sin(t * Math.PI * 2)))

function droplet(x: number, y: number, width: number, height: number) {
  const side = (sign: number) => samples(40, t => {
    const a = p(x, y - height / 2), b = p(x + sign * width * .11, y - height * .17)
    const c = p(x + sign * width, y + height / 2), d = p(x, y + height / 2)
    return mix(mix(mix(a, b, t), mix(b, c, t), t), mix(mix(b, c, t), mix(c, d, t), t), t)
  })
  return [...side(1), ...side(-1).reverse().slice(1)]
}

const fire = { points: loop([p(165, 70), p(215, 157), p(115, 157)]), element: 'fire' } as const
const water = { points: droplet(185, 146, 98, 112), element: 'water' } as const
const wind = { points: samples(64, t => p(63 + 182 * t, 146 + 16 * Math.sin(t * Math.PI * 2))), element: 'wind' } as const
const earth = { points: loop([p(169, 65), p(225, 124), p(169, 184), p(113, 124)]), element: 'earth' } as const
const fireCircle = (x: number, y: number, radius: number) => ({ points: ring(x, y, radius), element: 'fire' as const })

export const cpuRecipes: readonly CpuRecipe[] = [
  { name: '火球', weight: 20, seconds: 1.5, expected: 'fire', rings: 0, shots: 1, strokes: [fire] },
  { name: '水球', weight: 15, seconds: 1.5, expected: 'water', rings: 0, shots: 1, strokes: [water] },
  { name: '風弾', weight: 15, seconds: 1.2, expected: 'wind', rings: 0, shots: 1, strokes: [wind] },
  { name: '岩弾', weight: 15, seconds: 1.8, expected: 'earth', rings: 0, shots: 1, strokes: [earth] },
  { name: '強化火球', weight: 10, seconds: 2.5, expected: 'fire', rings: 1, shots: 1, strokes: [fire, fireCircle(165, 117, 67)] },
  { name: '三連火球', weight: 10, seconds: 3, expected: 'fire', rings: 0, shots: 3,
    strokes: [fire, fireCircle(95, 197, 10), fireCircle(165, 197, 14), fireCircle(235, 197, 11)] },
  { name: '雷撃', weight: 8, seconds: 3.5, expected: 'lightning', rings: 0, shots: 1, strokes: [fire, wind] },
  { name: '氷弾', weight: 7, seconds: 3.5, expected: 'ice', rings: 0, shots: 1, strokes: [water, wind] },
]

const frame = { points: loop([p(100, 88), p(260, 88), p(260, 210), p(100, 210)]), element: 'neutral' } as const
function guardMark(mark: { points: readonly Point[]; element: BaseElement }) {
  const { minX, maxX, minY, maxY } = bounds(mark.points)
  return { element: mark.element, points: mark.points.map(({ x, y }) =>
    p(180 + (x - (minX + maxX) / 2) * .55, 149 + (y - (minY + maxY) / 2) * .55)) }
}
export const cpuGuardRecipes: readonly CpuRecipe<BaseElement | 'neutral'>[] = [
  { name: '魔力障壁', weight: 1, seconds: 1.1, expected: 'neutral', rings: 0, shots: 0, strokes: [frame] },
  ...[fire, water, wind, earth].map(mark => ({
    name: `${mark.element} 障壁`, weight: 1, seconds: 1.65, expected: mark.element, rings: 0, shots: 0, strokes: [guardMark(mark), frame],
  })),
]

export function cpuSheet(recipe: CpuRecipe, random: () => number, amount = 1): Sheet {
  const width = 360, height = 300, d = cpuSettings.distortion
  const jitter = (range: number) => (random() * 2 - 1) * range * amount
  const dx = jitter(d.offset), dy = jitter(d.offset), rotation = jitter(d.rotation)
  const sx = 1 + jitter(d.scale), sy = 1 + jitter(d.scale), shear = jitter(d.shear)
  const sin = Math.sin(rotation), cos = Math.cos(rotation)
  const strokes = recipe.strokes.map(({ points: path }, id) => {
    const phase = random() * Math.PI * 2, wiggle = jitter(d.wobble)
    const closed = path[0].x === path.at(-1)!.x && path[0].y === path.at(-1)!.y
    const points = path.map((point, index) => {
      const t = index / (path.length - 1)
      const angle = t * 4 * Math.PI + phase
      const x = (point.x - width / 2) * sx + (point.y - height / 2) * shear + Math.sin(angle) * wiggle
      const y = (point.y - height / 2) * sy + Math.cos(angle) * wiggle
      return { x: width / 2 + x * cos - y * sin + dx, y: height / 2 + x * sin + y * cos + dy,
        time: (id + t) * recipe.seconds * 1000 / recipe.strokes.length }
    })
    if (closed) Object.assign(points.at(-1)!, { x: points[0].x, y: points[0].y })
    return { id, points }
  })
  return { width, height, strokes }
}
