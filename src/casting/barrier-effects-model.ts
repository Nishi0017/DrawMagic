import type { Point3 } from '../duel/collision.ts'
import type { BasicMagic } from '../magic/generate.ts'
import type { Point } from '../recognition/geometry.ts'
import type { Shape } from '../recognition/recognize.ts'

export const barrierEffects = {
  formation: .54, impact: .46, break: .54, propagation: .115,
  dissolve: .48, afterglow: .19, replace: .18, merge: .17,
  impacts: 3, cracks: 36, shards: 24,
} as const

const square: readonly Point[] = [{ x: -.5, y: -.5 }, { x: .5, y: -.5 }, { x: .5, y: .5 }, { x: -.5, y: .5 }]
export interface BarrierOutline { corners: readonly Point[]; path: readonly Point[] }
export const squareOutline: BarrierOutline = { corners: square, path: square }

export function barrierOutline(spell: BasicMagic, shapes: readonly Shape[]): BarrierOutline {
  const id = spell.behavior?.applications.find(item => item.role === 'barrier')?.shapeIds[0] ?? spell.reason.markId
  const shape = shapes.find(item => item.id === id)
  if (!shape || shape.vertices.length !== 4) return squareOutline
  const edges = shape.vertices.map((a, i) => {
    const b = shape.vertices[(i + 1) % 4], x = b.x - a.x, y = b.y - a.y
    return { angle: Math.atan2(y * Math.sign(x), Math.abs(x)), horizontal: Math.abs(x) / Math.max(1e-8, Math.hypot(x, y)) }
  })
  const axis = edges[0].horizontal + edges[2].horizontal >= edges[1].horizontal + edges[3].horizontal ? 0 : 1
  const angle = (edges[axis].angle + edges[axis + 2].angle) / 2
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const project = (p: Point) => ({ x: p.x * cos + p.y * sin, y: p.x * sin - p.y * cos })
  const corners = shape.vertices.map(project)
  const path = (shape.outline?.length ? shape.outline : shape.vertices).map(project)
  const minX = Math.min(...corners.map(p => p.x)), minY = Math.min(...corners.map(p => p.y))
  const width = Math.max(...corners.map(p => p.x)) - minX, height = Math.max(...corners.map(p => p.y)) - minY
  if (!width || !height) return squareOutline
  const normalize = (p: Point) => ({
    x: Math.max(-.5, Math.min(.5, (p.x - minX) / width - .5)),
    y: Math.max(-.5, Math.min(.5, (p.y - minY) / height - .5)),
  })
  return { corners: corners.map(normalize), path: path.map(normalize) }
}

export function damageTier(ratio: number) {
  return ratio > .75 ? 0 : ratio > .50 ? 1 : ratio > .25 ? 2 : 3
}

export function localImpact(point: Point3, face: Point3 & { angle: number }, width: number, height: number) {
  const x = point.x - face.x, z = point.z - face.z
  const edge = (value: number) => Math.max(-.49, Math.min(.49, value))
  return { x: edge((x * Math.cos(face.angle) - z * Math.sin(face.angle)) / width), y: edge((point.y - face.y) / height) }
}

export function visualRandom(seed: number) {
  let value = seed >>> 0
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0
    return value / 2 ** 32
  }
}

// Damage is generated on contact and written into a persistent local-space buffer.
export function traceCracks(buffer: Float32Array, count: number, hit: Point, tier: number, angle: number) {
  const limit = Math.min(barrierEffects.cracks, Math.floor(buffer.length / 6))
  const target = Math.min(limit, count + (tier === 1 ? 3 : tier === 2 ? 7 : 11))
  const branches = tier + 1
  const edge = (n: number) => Math.max(-.492, Math.min(.492, n))
  let written = count
  for (let branch = 0; branch < branches && written < target; branch++) {
    const heading = angle + branch * 2.39996
    let x = hit.x, y = hit.y
    for (let step = 0; step < Math.ceil((target - count) / branches) && written < target; step++) {
      const turn = heading + (step % 2 ? -.27 : .22)
      const length = (.052 + .036 * tier) * (1 + step * .2)
      const nextX = edge(x + Math.cos(turn) * length), nextY = edge(y + Math.sin(turn) * length)
      if (Math.hypot(nextX - x, nextY - y) < .01) break
      buffer.set([x, y, .014, nextX, nextY, .014], written++ * 6)
      x = nextX
      y = nextY
      if (step === 0 && tier >= 2 && written < target) {
        buffer.set([x, y, .014, edge(x + Math.cos(turn + .86) * length * .7),
          edge(y + Math.sin(turn + .86) * length * .7), .014], written++ * 6)
      }
    }
  }
  return written
}
