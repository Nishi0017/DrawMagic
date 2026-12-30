import type { MagicEvaluation } from '../evaluation/evaluate.ts'
import type { Sheet } from '../parchment/sheet.ts'
import { distance, mix, segmentDistance, type Point } from '../recognition/geometry.ts'
import type { Shape } from '../recognition/recognize.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import { elementalMagic, neutralMagic, type Element, type Form } from './definitions.ts'

export const elementMarkSettings = {
  maxBarSlope: 0.36,
  minSideFraction: 0.22,
  maxSideFraction: 0.84,
  maxEndGapPaper: 0.017,
  maxEndGapLocal: 0.10,
  maxBarError: 0.085,
} as const

interface Crossbar {
  shapeId: string
  crossings: [Point, Point]
  endpointAllowance: number
  missingLength: number
}

interface MagicReason {
  rule: 'triangle' | 'crossed-triangle' | 'neutral-shape'
  markId: string
  crossbar?: Crossbar
  ambiguousBars?: string[]
}

export interface BasicMagic {
  id: string
  name: string
  element: Element
  form: Form
  shapeIds: string[]
  usedStrokeIds: number[]
  borders: { shapeId: string; strokeIds: number[]; role: 'reinforcement' }[]
  accuracy: number | null
  complexity: number
  reason: MagicReason
}

function isTriangle(shape: Shape): shape is Shape & { kind: 'triangle-up' | 'triangle-down' } {
  return shape.kind === 'triangle-up' || shape.kind === 'triangle-down'
}

type Triangle = ReturnType<typeof triangleSides>
function triangleSides(shape: Shape & { kind: 'triangle-up' | 'triangle-down' }) {
  if (shape.vertices.length !== 3) return
  const sorted = [...shape.vertices].sort((a, b) => a.y - b.y)
  const tip = shape.kind === 'triangle-up' ? sorted.shift()! : sorted.pop()!
  const [left, right] = sorted.sort((a, b) => a.x - b.x)
  return { tip, left, right }
}

function findCrossing(sides: NonNullable<Triangle>, line: Shape, sheet: Sheet, points: readonly Point[]): Crossbar | undefined {
  const s = elementMarkSettings
  if (line.vertices.length !== 2) return
  const [start, end] = [...line.vertices].sort((a, b) => a.x - b.x)
  const dx = end.x - start.x, dy = end.y - start.y
  if (dx <= 0 || Math.abs(dy) > dx * s.maxBarSlope) return
  const { tip, left, right } = sides
  const project = (p: Point) => p.y - start.y - (p.x - start.x) * dy / dx
  const tipSide = project(tip)
  function sideIntersection(base: Point) {
    const baseSide = project(base)
    if (tipSide * baseSide >= 0) return
    const ratio = tipSide / (tipSide - baseSide)
    if (ratio < s.minSideFraction || ratio > s.maxSideFraction) return
    return mix(tip, base, ratio)
  }
  const a = sideIntersection(left), b = sideIntersection(right)
  if (!a || !b) return
  const [first, last] = [a, b].sort((p, q) => p.x - q.x)
  const width = distance(first, last)
  const allowance = Math.min(Math.min(sheet.width, sheet.height) * s.maxEndGapPaper, width * s.maxEndGapLocal)
  const missingLeft = start.x > first.x ? distance(start, first) : 0
  const missingRight = end.x < last.x ? distance(end, last) : 0
  if (missingLeft > allowance || missingRight > allowance) return
  // Check the recorded ink too, so a fitted horizontal axis cannot turn an
  // unrelated stroke into a crossbar.
  const error = points.reduce((sum, point) => sum + segmentDistance(point, start, end) ** 2, 0)
  if (Math.sqrt(error / points.length) > width * s.maxBarError) return
  return { shapeId: line.id, crossings: [first, last], endpointAllowance: allowance, missingLength: missingLeft + missingRight }
}

export function generateMagic(sheet: Sheet, shapes: Shape[], structure: RelationAnalysis, evaluation: MagicEvaluation) {
  const shapeById = new Map(shapes.map(shape => [shape.id, shape]))
  const strokes = new Map(sheet.strokes.map(stroke => [stroke.id, stroke]))
  const connectors = new Set(structure.connections.connectorShapeIds)
  const triangles = shapes.filter(isTriangle)
  const bars = new Map<string, Crossbar[]>()
  const owners = new Map<string, number>()
  const outer = new Map<string, Set<string>>()
  for (const relation of structure.relations) {
    if (!relation.contains || shapeById.get(relation.contains)?.kind !== 'circle') continue
    const child = relation.ids.find(id => id !== relation.contains)!
    const parents = outer.get(child) ?? new Set<string>()
    parents.add(relation.contains)
    outer.set(child, parents)
  }
  const lines = shapes.filter(shape => shape.kind === 'line' && !connectors.has(shape.id))
  for (const triangle of triangles) {
    const sides = triangleSides(triangle)
    if (!sides) continue
    const possible: Crossbar[] = []
    for (const line of lines) {
      const a = triangle.bounds, b = line.bounds
      if (b.maxY < a.minY || b.minY > a.maxY || b.maxX < a.minX || b.minX > a.maxX) continue
      const points = line.strokeIds.flatMap(id => strokes.get(id)!.points)
      const bar = findCrossing(sides, line, sheet, points)
      if (bar) {
        possible.push(bar)
        owners.set(bar.shapeId, (owners.get(bar.shapeId) ?? 0) + 1)
      }
    }
    bars.set(triangle.id, possible)
  }

  const used = new Set<string>()
  const borderIds = new Set<string>()
  const accuracy = new Map(evaluation.shapes.map(score => [score.shapeId, score.accuracy]))
  const spells: BasicMagic[] = []

  function add(mark: Shape, element: Element, definition: { name: string; form: Form }, reason: MagicReason) {
    const crossbar = reason.crossbar?.shapeId
    const enclosing = element === 'neutral' ? [] : [...(outer.get(mark.id) ?? [])]
    const borders = enclosing.map(id => shapeById.get(id)!).sort((a, b) => a.order - b.order)
      .map(shape => ({ shapeId: shape.id, strokeIds: shape.strokeIds, role: 'reinforcement' as const }))
    for (const border of borders) borderIds.add(border.shapeId)
    const shapeIds = [mark.id, ...(crossbar ? [crossbar] : []), ...borders.map(border => border.shapeId)]
    for (const id of shapeIds) used.add(id)
    const usedIds = new Set(shapeIds.flatMap(id => shapeById.get(id)!.strokeIds))
    const scores = shapeIds.flatMap(id => {
      const value = accuracy.get(id)
      return value === undefined ? [] : [value]
    })
    spells.push({
      id: `magic-${mark.id}`, ...definition, element, shapeIds,
      usedStrokeIds: sheet.strokes.filter(stroke => usedIds.has(stroke.id)).map(stroke => stroke.id),
      borders,
      accuracy: scores.length ? Math.round(scores.reduce((sum, x) => sum + x, 0) / scores.length * 10) / 10 : evaluation.accuracy,
      complexity: evaluation.complexity,
      reason,
    })
  }

  if (triangles.length) {
    for (const triangle of triangles) {
      const possible = bars.get(triangle.id) ?? []
      const crossbar = possible.length === 1 && owners.get(possible[0].shapeId) === 1 ? possible[0] : undefined
      const up = triangle.kind === 'triangle-up'
      const element = up ? crossbar ? 'wind' : 'fire' : crossbar ? 'earth' : 'water'
      add(triangle, element, elementalMagic[element], {
        rule: crossbar ? 'crossed-triangle' : 'triangle', markId: triangle.id, crossbar,
        ambiguousBars: !crossbar && possible.length ? possible.map(bar => bar.shapeId) : undefined,
      })
    }
  } else {
    for (const shape of shapes) {
      if (shape.kind === 'triangle-up' || shape.kind === 'triangle-down' || connectors.has(shape.id)) continue
      add(shape, 'neutral', neutralMagic[shape.kind], { rule: 'neutral-shape', markId: shape.id })
    }
  }
  const usedStrokes = new Set(shapes.filter(shape => used.has(shape.id)).flatMap(shape => shape.strokeIds))
  return {
    spells,
    borderShapeIds: [...borderIds],
    usedStrokeIds: sheet.strokes.filter(stroke => usedStrokes.has(stroke.id)).map(stroke => stroke.id),
    unusedShapeIds: shapes.filter(shape => !used.has(shape.id)).map(shape => shape.id),
    unusedStrokeIds: sheet.strokes.filter(stroke => !usedStrokes.has(stroke.id)).map(stroke => stroke.id),
    accuracy: evaluation.accuracy,
    complexity: evaluation.complexity,
  }
}

export type MagicGeneration = ReturnType<typeof generateMagic>
