import type { Sheet } from '../src/parchment/sheet.ts'
import { mix, type Point } from '../src/recognition/geometry.ts'

export const point = (x: number, y: number): Point => ({ x, y })
const range = (n: number, callback: (i: number) => Point) => Array.from({ length: n }, (_, i) => callback(i))

export function ring(x: number, y: number, radius: number, wobble = 0, ratio = 1, samples = 120) {
  return range(samples + 1, i => {
    const a = i / samples * Math.PI * 2
    const r = radius + wobble * (0.65 * Math.sin(a * 3) + 0.35 * Math.cos(a * 5))
    return point(x + r * Math.cos(a), y + r * ratio * Math.sin(a))
  })
}

export const triangleVertices = [point(163, 61), point(244, 201), point(82, 201)]

export function edges(vertices: Point[], wobble = 0, samples = 28) {
  return vertices.map((a, i) => {
    const b = vertices[(i + 1) % vertices.length]
    return range(samples + 1, j => {
      const p = mix(a, b, j / samples)
      const error = Math.sin(Math.PI * j / samples) * wobble * (i % 2 ? -1 : 1)
      return point(p.x + error, p.y - error)
    })
  })
}

export const single = (paths: Point[][]) => paths.flatMap((path, i) => i === 0 ? path : path.slice(1))

export function makeSheet(...paths: Point[][]): Sheet {
  return {
    width: 360, height: 300,
    strokes: paths.map((points, id) => ({ id, points: points.map((p, i) => ({ ...p, time: id * 1000 + i })) })),
  }
}

export const examples = {
  'clean-circle': makeSheet(ring(160, 143, 71)),
  'warped-circle': makeSheet(ring(160, 143, 71, 9.5)),
  'clean-triangle': makeSheet(single(edges(triangleVertices))),
  'warped-triangle': makeSheet(single(edges([point(148, 63), point(238, 186), point(75, 212)], 7))),
  'smooth-unknown': makeSheet(range(90, i => {
    const a = i / 89 * Math.PI * 1.41 + 0.2
    return point(154 + Math.cos(a) * 79, 154 + Math.sin(a) * 56)
  })),
  'scribble': makeSheet(range(95, i => point(159 + Math.sin(i * 2.77) * 77 + Math.cos(i * 0.74) * 19,
    149 + Math.sin(i * 2.41) * 64))),
  'combined': makeSheet(ring(170, 146, 105), ...edges([point(169, 67), point(238, 185), point(100, 185)]),
    ring(171, 149, 24), [point(170, 135), point(170, 164)]),
  'repeat-circle': makeSheet(...Array.from({ length: 15 }, () => ring(160, 143, 71))),
}

export function droplet(x: number, y: number, width: number, height: number, asymmetry = 0) {
  function side(sign: number) {
    const a = point(x, y - height / 2)
    const b = point(x + width * (sign * .11 + asymmetry), y - height * .17)
    const c = point(x + width * (sign + asymmetry), y + height / 2)
    const d = point(x, y + height / 2)
    return range(41, i => {
      const t = i / 40, u = 1 - t
      return point(u ** 3 * a.x + 3 * u ** 2 * t * b.x + 3 * u * t ** 2 * c.x + t ** 3 * d.x,
        u ** 3 * a.y + 3 * u ** 2 * t * b.y + 3 * u * t ** 2 * c.y + t ** 3 * d.y)
    })
  }
  return single([side(1), side(-1).reverse()])
}

export function wave(x: number, y: number, width: number, amplitude: number, cycles = 1) {
  return range(65, i => point(x + width * i / 64, y + amplitude * Math.sin(i / 64 * Math.PI * 2 * cycles)))
}
