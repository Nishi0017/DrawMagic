import type { MagicEvaluation } from '../evaluation/evaluate.ts'
import type { Sheet } from '../parchment/sheet.ts'
import type { Shape } from '../recognition/recognize.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import { resolveBehaviors, type MagicBehavior, type Rejection } from './behavior.ts'
import { elementalMagic, elementForKind, fusionMagic, neutralMagic, type Element, type Form } from './definitions.ts'
import { resolveFusion, type FusionDecision } from './fusion.ts'

interface MagicReason {
  rule: 'element-mark' | 'neutral-shape' | 'fusion' | 'containment'
  markId: string
}

export interface BasicMagic {
  id: string
  name: string
  element: Element
  form: Form
  shapeIds: string[]
  usedStrokeIds: number[]
  borders: { shapeId: string; strokeIds: number[]; role: 'reinforcement' | 'speed' | 'barrier' }[]
  behavior?: MagicBehavior
  accuracy: number | null
  complexity: number
  reason: MagicReason
  fusion?: FusionDecision
}

export function generateMagic(sheet: Sheet, shapes: Shape[], structure: RelationAnalysis, evaluation: MagicEvaluation, limits: { maxShots?: number } = {}) {
  const shapeById = new Map(shapes.map(shape => [shape.id, shape]))
  const connectors = new Set(structure.connections.connectorShapeIds)
  const marks = shapes.filter(shape => elementForKind(shape.kind))
  const { decisions, fusionByMark } = resolveFusion(shapes, marks, structure)
  const grouped = new Set<string>()
  const groups: Shape[][] = []
  for (const mark of marks) {
    if (grouped.has(mark.id)) continue
    const fusion = fusionByMark.get(mark.id)
    const group = fusion ? fusion.shapeIds.map(id => shapeById.get(id)!) : [mark]
    if (fusion?.primary && elementForKind(group[0].kind) !== fusion.primary) group.reverse()
    for (const member of group) grouped.add(member.id)
    groups.push(group)
  }
  const resolved = resolveBehaviors(sheet, shapes, marks, structure, evaluation, limits.maxShots, groups)
  const used = new Set<string>()
  const borderIds = new Set<string>()
  const accuracy = new Map(evaluation.shapes.map(score => [score.shapeId, score.accuracy]))
  const spells: BasicMagic[] = []

  function add(mark: Shape, element: Element, definition: { name: string; form: Form }, reason: MagicReason, fusion?: FusionDecision) {
    const behavior = resolved.behavior.get(mark.id)
    const borders = (behavior?.outer.shapeIds ?? []).map(id => {
      const shape = shapeById.get(id)!
      const role = shape.kind === 'ellipse' ? 'speed' as const
        : shape.kind === 'quadrilateral' ? 'barrier' as const : 'reinforcement' as const
      return { shapeId: shape.id, strokeIds: shape.strokeIds, role }
    })
    for (const border of borders) borderIds.add(border.shapeId)
    const shapeIds = [...new Set([...(fusion?.shapeIds ?? [mark.id]),
      ...(behavior?.applications.flatMap(item => item.shapeIds) ?? [])])]
    for (const id of shapeIds) used.add(id)
    const usedIds = new Set(shapeIds.flatMap(id => shapeById.get(id)!.strokeIds))
    const scores = shapeIds.flatMap(id => {
      const value = accuracy.get(id)
      return value === undefined ? [] : [value]
    })
    spells.push({
      id: `magic-${mark.id}`, name: definition.name, form: definition.form, element, shapeIds,
      usedStrokeIds: sheet.strokes.filter(stroke => usedIds.has(stroke.id)).map(stroke => stroke.id),
      borders,
      behavior,
      accuracy: scores.length ? Math.round(scores.reduce((sum, x) => sum + x, 0) / scores.length * 10) / 10 : evaluation.accuracy,
      complexity: evaluation.complexity,
      reason,
      ...(fusion ? { fusion } : {}),
    })
  }

  if (marks.length) {
    for (const [mark] of groups) {
      const element = elementForKind(mark.kind)!
      const fusion = fusionByMark.get(mark.id)
      if (fusion?.fusedElement) {
        const definition = fusionMagic[fusion.fusedElement]
        add(mark, fusion.fusedElement, { name: definition.name, form: fusion.primary ? elementalMagic[fusion.primary].form : definition.form },
          { rule: fusion.primary ? 'containment' : 'fusion', markId: mark.id }, fusion)
      } else {
        add(mark, element, elementalMagic[element], { rule: 'element-mark', markId: mark.id })
      }
    }
  } else {
    for (const shape of shapes) {
      if (connectors.has(shape.id)) continue
      add(shape, 'neutral', neutralMagic[shape.kind] ?? neutralMagic.unknown, { rule: 'neutral-shape', markId: shape.id })
    }
  }
  const usedStrokes = new Set(shapes.filter(shape => used.has(shape.id)).flatMap(shape => shape.strokeIds))
  const unusedShapeIds = shapes.filter(shape => !used.has(shape.id)).map(shape => shape.id)
  const rejected = new Set(resolved.reasons.map(item => item.shapeId))
  const unusedReasons: Rejection[] = [
    ...resolved.reasons.filter(item => !used.has(item.shapeId)),
    ...unusedShapeIds.filter(id => !rejected.has(id)).map(shapeId => ({ shapeId, reason: 'no-applicable-role' as const })),
  ]
  return {
    spells,
    fusionDecisions: decisions,
    unusedReasons,
    borderShapeIds: [...borderIds],
    usedStrokeIds: sheet.strokes.filter(stroke => usedStrokes.has(stroke.id)).map(stroke => stroke.id),
    unusedShapeIds,
    unusedStrokeIds: sheet.strokes.filter(stroke => !usedStrokes.has(stroke.id)).map(stroke => stroke.id),
    accuracy: evaluation.accuracy,
    complexity: evaluation.complexity,
  }
}

export type MagicGeneration = ReturnType<typeof generateMagic>
