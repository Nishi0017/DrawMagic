import { dropFit } from '../recognition/element-outlines.ts'
import type { Stroke } from '../parchment/sheet.ts'
import type { Shape } from '../recognition/recognize.ts'
import { bounds, clamp, distance, mean, mix, resample, rms, segmentDistance, turn, type Point } from '../recognition/geometry.ts'
import { evaluationSettings as s } from './settings.ts'

export type Metric = 'roundness' | 'straightness' | 'closure' | 'vertexAngles' |
  'sideUniformity' | 'smoothness' | 'symmetry' | 'idealFit' | 'reversals'

export const points100 = (score: number) => Math.round(clamp(score) * 1000) / 10

export function rankFor(score: number) {
  return s.ranks.find(([, threshold]) => score >= threshold)?.[0] ?? 'F'
}

function closure(strokes: Stroke[], span: number) {
  const ends = strokes.flatMap(stroke => [stroke.points[0], stroke.points.at(-1)!])
  let gap = 0
  while (ends.length > 1) {
    let best = Infinity, a = 0, b = 1
    for (let i = 0; i < ends.length; i++) {
      for (let j = i + 1; j < ends.length; j++) {
        if (strokes.length > 1 && ends.length === strokes.length * 2 && (i >> 1) === (j >> 1)) continue
        const length = distance(ends[i], ends[j])
        if (length < best) {
          best = length
          a = i
          b = j
        }
      }
    }
    gap = Math.max(gap, best)
    ends.splice(b, 1)
    ends.splice(a, 1)
  }
  return clamp(1 - gap / (span * s.closureError))
}

function reflection(points: Point[], angle: number, span: number) {
  const x = mean(points.map(p => p.x)), y = mean(points.map(p => p.y))
  const scores = [angle, angle + Math.PI / 2].map(axis => {
    const cos = Math.cos(2 * axis), sin = Math.sin(2 * axis)
    const errors = points.map(point => {
      const dx = point.x - x, dy = point.y - y
      const reflected = { x: x + cos * dx + sin * dy, y: y + sin * dx - cos * dy }
      let gap = Infinity
      for (const other of points) gap = Math.min(gap, (reflected.x - other.x) ** 2 + (reflected.y - other.y) ** 2)
      return gap
    })
    return clamp(1 - Math.sqrt(mean(errors)) / (span * s.symmetryError))
  })
  return Math.max(...scores)
}

function handwriting(strokes: Stroke[]) {
  const turns = strokes.flatMap(({ points }) => {
    if (points.length < 3) return []
    const sampled = resample(points, s.shapeSamples, false)
    // Attenuate the small corners produced by sparsely sampling a smooth arc.
    const smoothed = sampled.map((point, i) => i === 0 || i === sampled.length - 1 ? point
      : mix(point, mix(sampled[i - 1], sampled[i + 1], 0.5), s.smoothnessSmoothing))
    return smoothed.slice(1, -1).map((p, i) => turn(smoothed[i], p, smoothed[i + 2]))
  })
  const changes = turns.slice(1).map((angle, i) => Math.atan2(Math.sin(angle - turns[i]), Math.cos(angle - turns[i])))
  return {
    smoothness: changes.length ? clamp(1 - rms(changes) / s.smoothnessError -
      s.turnQuality * mean(turns.map(angle => Number(Math.abs(angle) > s.tangentNoiseThreshold)))) : 1,
    reversals: turns.length ? clamp(1 - mean(turns.map(angle => Number(Math.abs(angle) > s.reversalAngle))) * s.reversalPenalty) : 1,
  }
}

function ellipseFit(points: Point[], angle: number) {
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const projected = points.map(p => ({ x: p.x * cos + p.y * sin, y: p.y * cos - p.x * sin }))
  const box = bounds(projected)
  const rx = (box.maxX - box.minX) / 2, ry = (box.maxY - box.minY) / 2
  const cx = box.minX + rx, cy = box.minY + ry
  const radialError = rms(projected.map(p => Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1))
  const ratio = Math.min(rx, ry) / Math.max(rx, ry)
  return { idealFit: clamp(1 - radialError / s.radiallyFittedError), roundness: clamp(1 - (1 - ratio + radialError) / s.roundnessError) }
}

function cornerQuality(vertices: Point[], outline: Point[]) {
  const errors = vertices.map((vertex, i) => {
    const previous = vertices.at(i - 1)!, next = vertices[(i + 1) % vertices.length]
    const expected = Math.abs(turn(previous, vertex, next))
    let nearest = 0
    for (let j = 1; j < outline.length; j++) {
      if (distance(vertex, outline[j]) < distance(vertex, outline[nearest])) nearest = j
    }
    const window = Math.min(s.cornerWindow, Math.floor((outline.length - 1) / 2))
    const measured = Math.abs(turn(outline.at(nearest - window)!, outline[nearest], outline[(nearest + window) % outline.length]))
    return Math.abs(expected - measured)
  })
  return clamp(1 - rms(errors) / s.cornerError)
}

export function evaluateShape(shape: Shape, strokes: Stroke[]) {
  const span = Math.max(shape.size.width, shape.size.height)
  const { smoothness, reversals } = handwriting(strokes)
  const metrics: Partial<Record<Metric, number>> = {}
  let weights: Partial<Record<Metric, number>> = s.weights.freehand
  if (span > 0 && shape.kind !== 'dot') {
    metrics.smoothness = smoothness
    metrics.reversals = reversals
    const path = shape.outline ?? strokes.flatMap(stroke => stroke.points)
    const samples = resample(path, s.shapeSamples, Boolean(shape.outline))
    metrics.symmetry = reflection(resample(path, s.symmetrySamples, Boolean(shape.outline)), shape.angle, span)
    if (shape.outline) metrics.closure = closure(strokes, span)
    if (shape.kind === 'circle' || shape.kind === 'ellipse') {
      const fit = ellipseFit(samples, shape.angle)
      metrics.idealFit = fit.idealFit
      if (shape.kind === 'circle') metrics.roundness = fit.roundness
      weights = shape.kind === 'circle' ? s.weights.round : s.weights.ellipse
    } else if (shape.kind === 'droplet') {
      const fit = dropFit(samples)
      metrics.idealFit = clamp(1 - (fit?.error ?? s.dropFitError) / s.dropFitError)
      weights = s.weights.ellipse
    } else if (shape.kind === 'line') {
      const error = rms(samples.map(p => segmentDistance(p, samples[0], samples.at(-1)!))) / span
      metrics.idealFit = metrics.straightness = clamp(1 - error / s.straightError)
      weights = s.weights.straight
    } else if (shape.outline && shape.vertices.length >= 3) {
      const edges = shape.vertices.map((start, i) => ({ start, end: shape.vertices[(i + 1) % shape.vertices.length] }))
      const error = rms(samples.map(p => Math.min(...edges.map(({ start, end }) => segmentDistance(p, start, end))))) / span
      metrics.idealFit = clamp(1 - error / s.polygonError)
      metrics.vertexAngles = cornerQuality(shape.vertices, samples)
      const lengths = edges.map(({ start, end }) => distance(start, end))
      const typical = mean(lengths)
      metrics.sideUniformity = clamp(1 - rms(lengths.map(length => length / typical - 1)))
      // The fitted polygon uses the drawn angles and lengths. Symmetry and
      // equal side lengths are descriptors, never prerequisites for accuracy.
      weights = s.weights.polygon
    }
  }
  const breakdown = Object.entries(weights).flatMap(([key, weight]) => {
    const metric = key as Metric
    const value = metrics[metric]
    return value === undefined ? [] : [{ metric, score: points100(value), weight }]
  })
  const accuracy = breakdown.length ? points100(breakdown.reduce((sum, item) => sum + item.score * item.weight, 0) / 100) : 100
  return {
    shapeId: shape.id, kind: shape.kind, recognitionConfidence: points100(shape.confidence),
    accuracy, rank: rankFor(accuracy), metrics: Object.fromEntries(
      Object.entries(metrics).map(([name, score]) => [name, points100(score)]),
    ) as Partial<Record<Metric, number>>, breakdown,
  }
}
