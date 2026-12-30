import { distance, resample, segmentDistance, type Point } from '../recognition/geometry.ts'
import type { Shape } from '../recognition/recognize.ts'
import { behaviorSettings as s } from './behavior-settings.ts'

export const span = (shape: Shape) => Math.max(shape.size.width, shape.size.height)

export function triangleGap(point: Point, mark: Shape) {
  const vertices = mark.vertices
  if (vertices.length !== 3) return -distance(point, mark.center)
  const edges = vertices.map((a, i) => {
    const b = vertices[(i + 1) % vertices.length]
    return {
      side: (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x),
      gap: segmentDistance(point, a, b),
    }
  })
  const magnitude = Math.min(...edges.map(edge => edge.gap))
  return edges.every(edge => edge.side >= 0) || edges.every(edge => edge.side <= 0) ? magnitude : -magnitude
}

export function anchorAllowance(mark: Shape, paperSize: number) {
  return Math.min(span(mark) * s.maxAnchorGap, paperSize * s.maxPaperGap)
}

export function rayPath(mark: Shape, points: readonly Point[], paperSize: number) {
  if (points.length < 2) return
  const a = points[0], b = points.at(-1)!
  const first = triangleGap(a, mark), last = triangleGap(b, mark)
  const reverse = first < last
  const anchor = reverse ? last : first, away = reverse ? first : last
  const size = span(mark), tolerance = anchorAllowance(mark, paperSize)
  if (anchor < -tolerance || away > -size * s.minExtension || distance(a, b) < size * s.minLineLength) return
  const path = reverse ? [...points].reverse() : points
  const sampled = resample(path, s.pathSamples, false)
  const middle = sampled.slice(Math.ceil(sampled.length * s.maxThroughFraction))
  // A stroke arriving from outside may borrow a small endpoint gap; it
  // cannot cut across the mark to leave from the opposite side.
  if (anchor < 0 && middle.some(point => triangleGap(point, mark) > tolerance * 0.3)) return
  // A curved stroke may leave the near edge but must stay outside near its tip.
  if (sampled.slice(-4).some(point => triangleGap(point, mark) > tolerance * 0.3)) return
  const bend = Math.max(...sampled.map(point => segmentDistance(point, sampled[0], sampled.at(-1)!))) / distance(a, b)
  return { path, bend, gap: Math.max(0, -anchor) }
}

const directionRoutes = [
  ['right'], ['down', 'right'], ['down'], ['down', 'left'],
  ['left'], ['up', 'left'], ['up'], ['up', 'right'],
] as const

export function describeTrajectory(mark: Shape, path: readonly Point[], shapeId: string) {
  const root = path[0], tip = path.at(-1)!
  const dx = tip.x - root.x, dy = tip.y - root.y
  const angle = Math.atan2(dy, dx)
  const chord = Math.hypot(dx, dy)
  const length = path.slice(1).reduce((sum, p, i) => sum + distance(path[i], p), 0)
  return {
    sourceShapeId: shapeId,
    direction: { x: dx / chord, y: dy / chord },
    angle,
    routes: directionRoutes[(Math.round(angle / (Math.PI / 4)) + 8) % 8],
    length,
    normalizedLength: length / span(mark),
    curvature: Math.max(0, length / chord - 1),
    anchor: { x: (root.x - mark.center.x) / span(mark), y: (root.y - mark.center.y) / span(mark) },
    curve: resample(path, s.pathSamples, false).map(p => ({ x: (p.x - root.x) / length, y: (p.y - root.y) / length })),
  }
}

export type Trajectory = ReturnType<typeof describeTrajectory>
