import { diamondCorners, dropFit, polygonFallback } from './element-outlines.ts'
import { bounds, clamp, closedVertices, distance, intersections, mean, mix, resample, rms, segmentDistance, simplify, turn, type Point } from './geometry.ts'
import { recognitionSettings as s } from './settings.ts'

export type ShapeKind = 'dot' | 'line' | 'circle' | 'ellipse' | 'triangle-up' | 'triangle-down' |
  'droplet' | 'quadrilateral' | 'diamond' | 'pentagon' | 'hexagon' | 'star' | 'wave' | 'spiral' | 'lightning' | 'unknown'

export interface Match {
  kind: ShapeKind
  vertices: Point[]
  confidence: number
  precision: number | null
  angle?: number
}

function match(kind: ShapeKind, confidence: number, precision: number, vertices: Point[] = [], angle?: number): Match {
  return { kind, confidence: clamp(confidence), precision: clamp(precision), vertices, angle }
}

export function dimensions(path: readonly Point[]) {
  const box = bounds(path)
  const width = box.maxX - box.minX, height = box.maxY - box.minY
  const span = Math.max(width, height)
  const length = path.reduce((sum, point, i) => i ? sum + distance(path[i - 1], point) : sum, 0)
  return { box, span, length }
}

export function isClosed(path: readonly Point[], span: number, length: number) {
  return length >= span * s.closureLength && distance(path[0], path.at(-1)!) <= span * s.closureGap
}

function triangleMatch(vertices: Point[], confidence: number, precision: number) {
  const [top, middle, bottom] = [...vertices].sort((a, b) => a.y - b.y)
  const skew = (middle.y - top.y - (bottom.y - middle.y)) / (bottom.y - top.y)
  let tip = skew > 0 ? top : bottom
  let base = skew > 0 ? mix(middle, bottom, 0.5) : mix(top, middle, 0.5)
  if (Math.abs(skew) < s.triangleDirection) {
    // A wide triangle can have a clear base tilted enough to defeat the
    // vertical sort. Require one distinctly more horizontal edge.
    const edges = vertices.map((a, i) => {
      const b = vertices[(i + 1) % 3]
      return { center: mix(a, b, .5), tip: vertices[(i + 2) % 3], slope: Math.abs(a.y - b.y) / distance(a, b) }
    }).sort((a, b) => a.slope - b.slope)
    if (edges[0].slope > s.triangleBaseSlope || edges[1].slope - edges[0].slope < s.triangleBaseSeparation) return
    tip = edges[0].tip
    base = edges[0].center
  }
  return match(tip.y < base.y ? 'triangle-up' : 'triangle-down', confidence * (0.8 + 0.2 * Math.abs(skew)),
    precision, vertices, Math.atan2(tip.y - base.y, tip.x - base.x))
}

function analyzeClosed(points: Point[], span: number): Match | undefined {
  const candidates = closedVertices(points, span * s.vertexTolerance)
  let vertices = candidates.filter(point => {
    const i = points.indexOf(point)
    const step = s.cornerWindow
    return Math.abs(turn(points.at(i - step)!, point, points[(i + step) % points.length])) >= s.cornerAngle
  })
  const deviation = (corners: Point[]) => rms(points.map(point => Math.min(...corners.map((corner, i) =>
    segmentDistance(point, corner, corners[(i + 1) % corners.length]))))) / span

  // The diameter split can land next to a corner and divide it into two
  // short turns. Recover only a clearly convex five- or six-sided outline.
  if (vertices.length === 6 || vertices.length === 7) {
    const short = vertices.flatMap((point, i) =>
      distance(point, vertices[(i + 1) % vertices.length]) < span * s.splitCornerSpan ? [i] : [])
    if (short.length === 1) {
      const candidates = [short[0], (short[0] + 1) % vertices.length].map(drop => vertices.filter((_, i) => i !== drop))
      const recovered = candidates.map(outline => ({ outline, error: deviation(outline) }))
        .filter(({ outline, error }) => {
          const angles = outline.map((point, i) => turn(outline.at(i - 1)!, point, outline[(i + 1) % outline.length]))
          return error <= s.recoveredPolygonError && (angles.every(angle => angle > s.recoveredCornerTurn) ||
            angles.every(angle => angle < -s.recoveredCornerTurn))
        })
        .sort((a, b) => a.error - b.error)[0]
      if (recovered) vertices = recovered.outline
    }
  }
  const sides = vertices.map((point, i) => distance(point, vertices[(i + 1) % vertices.length]))
  const turns = vertices.map((point, i) => turn(vertices.at(i - 1)!, point, vertices[(i + 1) % vertices.length]))
  const error = deviation(vertices)
  const crossingCount = intersections(vertices)
  const validCorners = vertices.length >= 3 && Math.min(...sides) >= span * s.minSide && error < s.polygonError
  const center = { x: mean(vertices.map(p => p.x)), y: mean(vertices.map(p => p.y)) }

  if (validCorners && (vertices.length === 10 || (vertices.length === 5 && crossingCount === 5))) {
    const radii = vertices.map(p => distance(p, center))
    const alternating = vertices.length === 10 && crossingCount === 0 &&
      turns.every((value, i) => value * turns.at(i - 1)! < 0)
    const outer = alternating ? radii.filter((_, i) => i % 2 === radii.indexOf(Math.max(...radii)) % 2) : radii
    const inner = radii.filter(r => alternating && r < mean(outer) * (1 - s.starIndent))
    const irregularity = rms(outer.map(r => r / mean(outer) - 1))
    if ((crossingCount === 5 || inner.length === 5) && irregularity < s.starRegularity) {
      return match('star', 0.85 - error * 4, 1 - irregularity - error * 4, vertices)
    }
  }
  if (crossingCount) return
  const convex = turns.every(t => t > 0) || turns.every(t => t < 0)
  const splitCorner = turns.some(t => Math.abs(t) < s.elementSplitTurn) &&
    sides.some(side => side < span * s.elementSplitSide)
  if (!validCorners || splitCorner || vertices.length === 7 || vertices.length === 8) {
    const recovered = polygonFallback(points, span)
    if (recovered && (!validCorners || recovered.error <= error + s.elementSplitError)) {
      const { vertices, error } = recovered
      const confidence = .89 - error * 3
      if (vertices.length === 3) {
        const triangle = triangleMatch(vertices, confidence, 1 - error * 7)
        if (triangle) return triangle
      } else return match('diamond', confidence, 1 - error * 7, vertices)
    }
  }
  if (validCorners && vertices.length <= 6 && convex) {
    const regularity = rms(sides.map(value => value / mean(sides) - 1))
    const precision = 1 - error * 5 - regularity * 0.45
    const confidence = 0.97 - error * 5
    if (vertices.length === 3) return triangleMatch(vertices, confidence, precision)
    if (vertices.length === 4) {
      const diamond = diamondCorners(vertices)
      return match(diamond ? 'diamond' : 'quadrilateral', confidence, 1 - error * 5 - regularity * (diamond ? 0.4 : 0.12), vertices)
    }
    return match(vertices.length === 5 ? 'pentagon' : 'hexagon', confidence, precision, vertices)
  }
  const drop = dropFit(points)
  if (drop && drop.error < s.dropletError) {
    return match('droplet', .94 - drop.error * 1.7, 1 - drop.error * 4, [drop.tip], drop.angle - Math.PI / 2)
  }
  if (validCorners) return

  // Fit an oriented ellipse on the uniformly sampled contour.
  const cx = mean(points.map(p => p.x)), cy = mean(points.map(p => p.y))
  const dx = points.map(p => p.x - cx), dy = points.map(p => p.y - cy)
  const angle = Math.atan2(2 * mean(dx.map((x, i) => x * dy[i])), mean(dx.map((x, i) => x * x - dy[i] ** 2))) / 2
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const projected = dx.map((x, i) => ({ x: x * cos + dy[i] * sin, y: dy[i] * cos - x * sin }))
  const box = bounds(projected)
  const rx = (box.maxX - box.minX) / 2, ry = (box.maxY - box.minY) / 2
  const ratio = Math.min(rx, ry) / Math.max(rx, ry)
  if (ratio < s.minEllipseRatio) return
  const residual = rms(projected.map(p =>
    Math.hypot((p.x - (box.minX + rx)) / rx, (p.y - (box.minY + ry)) / ry) - 1))
  if (residual > s.ellipseError) return
  const round = ratio >= s.circleRatio
  const separation = Math.min(1, Math.abs(ratio - s.circleRatio) / 0.15)
  return match(round ? 'circle' : 'ellipse', 0.85 + 0.15 * separation - residual * 3,
    1 - residual * 4 - (round ? (1 - ratio) * 0.7 : 0), [], ry > rx ? angle + Math.PI / 2 : angle)
}

function spiral(points: Point[], span: number): Match | undefined {
  for (const ordered of [points, [...points].reverse()]) {
    const origin = ordered[0]
    const spiralPoints = ordered.filter(p => distance(p, origin) > span * s.spiralCoreRadius)
    if (spiralPoints.length < points.length / 2) continue
    const angles = spiralPoints.map(p => Math.atan2(p.y - origin.y, p.x - origin.x))
    const deltas = angles.slice(1).map((angle, i) => Math.atan2(Math.sin(angle - angles[i]), Math.cos(angle - angles[i])))
    const rotation = deltas.reduce((sum, angle) => sum + angle, 0)
    const consistency = Math.abs(rotation) / deltas.reduce((sum, angle) => sum + Math.abs(angle), 0)
    const radii = spiralPoints.map(p => distance(p, origin))
    const window = Math.ceil(radii.length * 0.25)
    const growth = (mean(radii.slice(-window)) - mean(radii.slice(0, window))) / Math.max(...radii)
    if (Math.abs(rotation) >= Math.PI * 2 * s.spiralTurns && consistency > s.spiralConsistency && growth > s.spiralGrowth) {
      return match('spiral', 0.66 + growth * 0.25, consistency * growth)
    }
  }
}

function analyzeOpen(points: Point[], span: number, length: number): Match | undefined {
  const first = points[0], last = points.at(-1)!
  const chord = distance(first, last)
  let straight: Match | undefined
  if (chord >= span * s.lineMinChord) {
    const error = rms(points.map(point => segmentDistance(point, first, last))) / chord
    if (error < s.lineError && length / chord < s.lineTravel) {
      straight = match('line', 0.98 - error * 5, 1 - error * 7, [first, last], Math.atan2(last.y - first.y, last.x - first.x))
    }
  }
  const almostStraight = straight && points.every(p => segmentDistance(p, first, last) < chord * s.almostStraight)
  if (almostStraight) return straight
  const coil = spiral(points, span)
  if (coil) return coil
  if (chord < span * s.openMinChord) return straight
  const dx = (last.x - first.x) / chord, dy = (last.y - first.y) / chord
  const along = points.map(p => (p.x - first.x) * dx + (p.y - first.y) * dy)
  const travel = along.slice(1).reduce((sum, x, i) => sum + Math.abs(x - along[i]), 0)
  if (travel / chord > s.openProgress) return straight

  const vertices = simplify(points, span * s.vertexTolerance)
  const turns = vertices.slice(1, -1).map((point, i) => turn(vertices[i], point, vertices[i + 2]))
  const error = rms(points.map(point => Math.min(...vertices.slice(1).map((vertex, i) =>
    segmentDistance(point, vertices[i], vertex))))) / span
  const sharp = vertices.slice(1, -1).every(point => {
    const i = points.indexOf(point)
    const step = s.cornerWindow
    return i >= step && i + step < points.length && Math.abs(turn(points[i - step], point, points[i + step])) >= s.lightningTurn
  })
  const lightning = sharp && turns.length >= 2 && turns.length <= 4 && error < s.lightningError &&
    turns.every((value, i) => Math.abs(value) > s.lightningTurn && (!i || value * turns[i - 1] < 0))
  const lateral = points.map(p => (p.y - first.y) * dx - (p.x - first.x) * dy)
  const amplitude = Math.max(...lateral) - Math.min(...lateral)
  if (amplitude < span * s.waveAmplitude) return straight
  // A wave needs two lobes around its chord. Fit a range of wavelengths
  // with free phase so the pen can start and stop between crests.
  if (Math.min(...lateral) < -amplitude * s.waveLobeBalance &&
      Math.max(...lateral) > amplitude * s.waveLobeBalance) {
    let best = Infinity
    for (const cycles of s.waveCycles) {
      const omega = cycles * Math.PI * 2
      const positions = along.map(x => x / chord)
      const a = positions.map(t => Math.sin(t * omega) - t * Math.sin(omega))
      const b = positions.map(t => Math.cos(t * omega) - 1 - t * (Math.cos(omega) - 1))
      const aa = mean(a.map(x => x * x)), bb = mean(b.map(x => x * x))
      const ab = mean(a.map((x, i) => x * b[i]))
      const ay = mean(a.map((x, i) => x * lateral[i])), by = mean(b.map((x, i) => x * lateral[i]))
      const det = aa * bb - ab * ab
      if (det < 1e-6) continue
      const sinWeight = (bb * ay - ab * by) / det, cosWeight = (aa * by - ab * ay) / det
      if (Math.hypot(sinWeight, cosWeight) < amplitude * s.waveMinFitStrength) continue
      best = Math.min(best, rms(lateral.map((value, i) => value - a[i] * sinWeight - b[i] * cosWeight)) / span)
    }
    if (best < Math.min(s.waveError, amplitude / span * s.waveLobeBalance) &&
        (!lightning || best < error * s.waveLightningFitRatio)) {
      return match('wave', 0.83 - best * 2, 1 - best * 5, vertices)
    }
  }
  if (lightning) return match('lightning', 0.87 - error * 4, 1 - error * 7, vertices)
  return straight
}

export function classify(path: readonly Point[], paperScale: number, closed: boolean): Match {
  const { span, length } = dimensions(path)
  if (span <= paperScale * s.dotSpan && length <= paperScale * s.dotSpan * 3) {
    return match('dot', 0.97, 1 - span / (paperScale * s.dotSpan * 2), [path[0]])
  }
  const samples = resample(path, s.samples, closed)
  const points = samples.map((point, i) => {
    const before = samples.at(i - 1), after = samples[(i + 1) % samples.length]
    if (!closed && (i === 0 || i === samples.length - 1)) return point
    return mix(point, mix(before!, after, 0.5), s.smoothing)
  })
  let result = closed ? analyzeClosed(points, span) : analyzeOpen(points, span, length)
  if (!closed && !result && length > span * s.elementClosureLength && distance(path[0], path.at(-1)!) < span * s.elementClosureGap) {
    const loop = analyzeClosed(resample(path, s.samples, true), span)
    if (loop && ['triangle-up', 'diamond', 'droplet'].includes(loop.kind)) result = loop
  }
  return result ?? { kind: 'unknown', confidence: 0, precision: null, vertices: [] }
}
