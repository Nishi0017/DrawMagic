import type { Sheet } from '../parchment/sheet.ts'
import type { Shape } from '../recognition/recognize.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import { clamp, distance, mean, mix, resample, rms, simplify, type Point } from '../recognition/geometry.ts'
import { measureInk, gridSymmetry } from './ink-grid.ts'
import { evaluateShape, points100, rankFor } from './shape-quality.ts'
import { evaluationSettings as s } from './settings.ts'

function intersectionCount(sheet: Sheet, structure: RelationAnalysis, unit: number) {
  const points: Point[] = []
  const radius = unit * s.intersectionMergeCells
  const bins = new Map<string, Point[]>()
  function add(point: Point) {
    const x = Math.floor(point.x / radius), y = Math.floor(point.y / radius)
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        if (bins.get(`${x + i}:${y + j}`)?.some(other => distance(other, point) <= radius)) return
      }
    }
    const key = `${x}:${y}`
    const bucket = bins.get(key) ?? []
    bucket.push(point)
    bins.set(key, bucket)
    points.push(point)
  }
  for (const relation of structure.relations) for (const point of relation.intersections) add(point)
  for (const { points: stroke } of sheet.strokes) {
    if (stroke.length < 4) continue
    const path = simplify(stroke.length > s.selfCrossingPoints ? resample(stroke, s.selfCrossingPoints, false) : stroke,
      unit * s.selfCrossingSimplification)
    for (let i = 0; i < path.length - 3; i++) {
      const a = path[i], b = path[i + 1]
      const rx = b.x - a.x, ry = b.y - a.y
      for (let j = i + 2; j < path.length - 1; j++) {
        const c = path[j], d = path[j + 1]
        const sx = d.x - c.x, sy = d.y - c.y
        const det = rx * sy - ry * sx
        if (!det) continue
        const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / det
        const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / det
        if (t > 0 && t < 1 && u > 0 && u < 1) add(mix(a, b, t))
      }
    }
  }
  return points.length
}

function placementRegularity(shapes: Shape[]) {
  if (shapes.length < 3) return null
  const centers = shapes.map(shape => shape.center).sort((a, b) => a.x - b.x)
  const gaps = centers.map((center, i) => {
    let best = Infinity
    for (const direction of [-1, 1]) {
      for (let j = i + direction; j >= 0 && j < centers.length; j += direction) {
        if (Math.abs(centers[j].x - center.x) > best) break
        best = Math.min(best, distance(center, centers[j]))
      }
    }
    return best
  })
  const typical = mean(gaps)
  return typical > 0 ? points100(1 - rms(gaps.map(gap => gap / typical - 1))) : null
}

function uniqueForms(shapes: Shape[], structure: RelationAnalysis) {
  const parent = new Map<string, string>()
  function root(id: string) {
    let result = id
    while (parent.has(result)) result = parent.get(result)!
    let current = id
    while (parent.has(current) && current !== result) {
      const next = parent.get(current)!
      parent.set(current, result)
      current = next
    }
    return result
  }
  for (const relation of structure.relations) {
    if (relation.overlap !== 'coincident') continue
    const a = root(relation.ids[0]), b = root(relation.ids[1])
    if (a !== b) parent.set(b, a)
  }
  const connectors = new Set(structure.connections.connectorShapeIds)
  const groups = new Map<string, Shape[]>()
  for (const shape of shapes) {
    if (connectors.has(shape.id)) continue
    const id = root(shape.id)
    const members = groups.get(id) ?? []
    members.push(shape)
    groups.set(id, members)
  }
  return [...groups.values()]
}

export function evaluateMagicCircle(sheet: Sheet, shapes: Shape[], structure: RelationAnalysis) {
  const strokes = new Map(sheet.strokes.map(stroke => [stroke.id, stroke]))
  const shortSide = Math.min(sheet.width, sheet.height)
  const shapeScores = shapes.map(shape => evaluateShape(shape, shape.strokeIds.map(id => strokes.get(id)!)))
  const ink = measureInk(sheet)
  const symmetry = gridSymmetry(ink)
  const intersections = intersectionCount(sheet, structure, ink.unit)
  const repetition = ink.totalLength ? clamp(ink.repeatedLength / ink.totalLength) : 0
  const backtrack = ink.totalLength ? clamp(ink.backtrackLength / ink.totalLength) : 0
  const groups = uniqueForms(shapes, structure)
  const distinct = groups.map(group => group[0])
  const scoreById = new Map(shapeScores.map(result => [result.shapeId, result]))
  const connectors = new Set(structure.connections.connectorShapeIds)
  const distinctScores = [...groups.map(group => mean(group.map(shape => scoreById.get(shape.id)!.accuracy))),
    ...shapeScores.filter(result => connectors.has(result.shapeId)).map(result => result.accuracy)]
  const figureAccuracy = distinctScores.length ? mean(distinctScores) : null
  const penalty = 100 * backtrack * s.backtrackWeight
  const accuracy = figureAccuracy === null ? null : points100((figureAccuracy - penalty) / 100)
  const depth = Math.max(0, ...structure.hierarchy.nodes.map(node => node.depth))
  const rawDepth = Math.max(0, ...structure.hierarchy.nodes.map(node => node.rawDepth))
  const closedFigures = shapes.filter(shape => Boolean(shape.outline)).length
  const controls = [...distinct, ...shapes.filter(shape => connectors.has(shape.id))].map(shape => {
    const { metrics } = scoreById.get(shape.id)!
    const reversals = (metrics.reversals ?? 100) / 100
    return shape.kind === 'unknown' ? (metrics.smoothness ?? 100) / 100 * s.complexity.unknownSmoothness
      + reversals * (1 - s.complexity.unknownSmoothness) : reversals
  })
  const coherence = controls.length
    ? clamp((mean(controls) - s.complexity.disorderThreshold) / (1 - s.complexity.disorderThreshold)) : 0
  const novelty = clamp(1 - repetition)
  // Low-coherence ink has small influence on topology and length. Repeated
  // traces cannot add new figures, cells, or edges simply by increasing length.
  const inputs = {
    forms: distinct.length * coherence * novelty,
    regions: ink.closedRegions * coherence,
    intersections: intersections * coherence * novelty,
    connections: structure.connections.edges.length * coherence,
    layers: Math.max(0, depth - 1) * coherence,
    ink: Math.min(ink.totalLength * novelty, ink.occupied.length * ink.unit) / shortSide * coherence,
  }
  const complexityBreakdown = Object.entries(inputs).map(([name, value]) => {
    const { weight, half } = s.complexity[name as keyof typeof inputs]
    return { component: name as keyof typeof inputs, input: value, points: Math.round(weight * value / (value + half) * 10) / 10, max: weight }
  })
  const complexity = points100(complexityBreakdown.reduce((sum, item) => sum + item.points, 0) / 100)

  const center = symmetry.center
  const distribution = Array.from({ length: s.radialBins }, (_, i) => ({
    from: i * s.radialBinWidth,
    to: i === s.radialBins - 1 ? null : (i + 1) * s.radialBinWidth,
    count: 0,
  }))
  if (center) {
    for (const shape of shapes) {
      const index = Math.min(distribution.length - 1, Math.floor(distance(center, shape.center) / shortSide / s.radialBinWidth))
      distribution[index].count++
    }
  }
  const byId = new Map(shapes.map(shape => [shape.id, shape]))
  const concentric = structure.relations.filter(relation => relation.concentric)
  const concentricScore = concentric.length ? points100(mean(concentric.map(relation => {
    const [a, b] = relation.ids.map(id => byId.get(id)!)
    const span = Math.min(Math.max(a.size.width, a.size.height), Math.max(b.size.width, b.size.height))
    return 1 - clamp(relation.placement.distance / span)
  }))) : null
  const area = sheet.width * sheet.height
  return {
    recognitionConfidence: shapes.length ? points100(mean(shapes.map(shape => shape.confidence))) : null,
    accuracy, rank: accuracy === null ? null : rankFor(accuracy), complexity,
    shapes: shapeScores,
    breakdown: { accuracy: { meanShapeAccuracy: figureAccuracy, backtrackPenalty: penalty }, complexity: complexityBreakdown, coherence, novelty },
    geometry: {
      totalLength: ink.totalLength,
      normalizedLength: ink.totalLength / shortSide,
      intersections, closedRegions: ink.closedRegions, closedFigures,
      shapeCount: shapes.length, strokeCount: sheet.strokes.length,
      density: ink.totalLength * shortSide / area,
      center,
      rotationSymmetry: symmetry.rotation.map(item => ({ ...item, score: points100(item.score) })),
      mirrorSymmetry: symmetry.reflection ? { ...symmetry.reflection, score: points100(symmetry.reflection.score) } : null,
      concentricPairs: concentric.length, concentricity: concentricScore,
      placementRegularity: placementRegularity(distinct),
      radialDistribution: distribution,
      depth, rawDepth,
      occupiedArea: Math.min(area, (ink.occupied.length + ink.innerCells) * ink.unit ** 2),
      inkArea: Math.min(area, ink.occupied.length * ink.unit ** 2),
      unknownRatio: shapes.length ? shapes.filter(shape => shape.kind === 'unknown').length / shapes.length : 0,
      overlapRatio: repetition, backtrackRatio: backtrack,
      gridCellSize: ink.unit,
    },
  }
}

export type MagicEvaluation = ReturnType<typeof evaluateMagicCircle>
