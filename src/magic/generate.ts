import type { MagicEvaluation } from '../evaluation/evaluate.ts'
import type { Sheet } from '../parchment/sheet.ts'
import type { Shape } from '../recognition/recognize.ts'
import { distance } from '../recognition/geometry.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import { calculateCombat, type CombatStats } from './combat.ts'
import { resolveBehaviors, type MagicBehavior, type Rejection } from './behavior.ts'
import { elementalMagic, elementForKind, evolvedMagic, fusionMagic, neutralMagic, type Element, type Form } from './definitions.ts'
import { resolveEvolution, type EvolutionDecision } from './evolution.ts'
import { span } from './trajectory.ts'
import { resolveFusion, type FusionDecision } from './fusion.ts'

interface MagicReason {
  rule: 'element-mark' | 'neutral-shape' | 'fusion' | 'containment' | 'evolution' | 'concentration'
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
  evolution?: EvolutionDecision
  barrierShape?: { width: number; height: number }
  combat: CombatStats
  launch?: { position: { x: number; y: number }; sizeScale: number }
}

function barrierShapeOf(shape: Shape, paperScale: number) {
  if (shape.vertices.length !== 4) return { width: shape.size.width / paperScale, height: shape.size.height / paperScale }
  const edges = shape.vertices.map((a, i) => {
    const b = shape.vertices[(i + 1) % 4]
    const length = distance(a, b)
    return { length, horizontal: Math.abs(a.x - b.x) / Math.max(length, 1e-6) }
  })
  const widths = edges[0].horizontal + edges[2].horizontal >= edges[1].horizontal + edges[3].horizontal ? 0 : 1
  return {
    width: (edges[widths].length + edges[widths + 2].length) / (2 * paperScale),
    height: (edges[1 - widths].length + edges[3 - widths].length) / (2 * paperScale),
  }
}

export function generateMagic(sheet: Sheet, shapes: Shape[], structure: RelationAnalysis, evaluation: MagicEvaluation, limits: { maxShots?: number } = {}) {
  const shapeById = new Map(shapes.map(shape => [shape.id, shape]))
  const connectors = new Set(structure.connections.connectorShapeIds)
  const marks = shapes.filter(shape => elementForKind(shape.kind))
  const { decisions, fusionByMark } = resolveFusion(shapes, marks, structure)
  const evolution = resolveEvolution(marks, structure, decisions)
  const grouped = new Set<string>()
  const groups: Shape[][] = []
  for (const mark of marks) {
    if (grouped.has(mark.id)) continue
    const fusion = fusionByMark.get(mark.id)
    const same = evolution.byMark.get(mark.id)
    const ids = same ? [...same.sourceShapeIds, ...same.tracedShapeIds] : fusion?.shapeIds ?? [mark.id]
    const group = ids.map(id => shapeById.get(id)!)
    if (fusion?.primary && elementForKind(group[0].kind) !== fusion.primary) group.reverse()
    for (const member of group) grouped.add(member.id)
    groups.push(group)
  }
  const resolved = resolveBehaviors(sheet, shapes, marks, structure, evaluation, limits.maxShots, groups)
  const used = new Set<string>()
  const borderIds = new Set<string>()
  const accuracy = new Map(evaluation.shapes.map(score => [score.shapeId, score.accuracy]))
  const spells: Omit<BasicMagic, 'combat'>[] = []

  function add(mark: Shape, element: Element, definition: { name: string; form: Form }, reason: MagicReason, group?: Shape[], fusion?: FusionDecision, same?: EvolutionDecision) {
    const behavior = resolved.behavior.get(mark.id)
    const barrierId = behavior?.applications.find(item => item.role === 'barrier')?.shapeIds[0]
    const barrier = barrierId ? shapeById.get(barrierId) : definition.form === 'barrier' || definition.form === 'ward' ? mark : undefined
    const paperScale = Math.min(sheet.width, sheet.height)
    const barrierShape = barrier && barrierShapeOf(barrier, paperScale)
    const borders = (behavior?.outer.shapeIds ?? []).map(id => {
      const shape = shapeById.get(id)!
      const role = shape.kind === 'ellipse' ? 'speed' as const
        : shape.kind === 'quadrilateral' ? 'barrier' as const : 'reinforcement' as const
      return { shapeId: shape.id, strokeIds: shape.strokeIds, role }
    })
    for (const border of borders) borderIds.add(border.shapeId)
    const shapeIds = [...new Set([...(group?.map(member => member.id) ?? [mark.id]),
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
      ...(barrierShape ? { barrierShape } : {}),
      accuracy: scores.length ? Math.round(scores.reduce((sum, x) => sum + x, 0) / scores.length * 10) / 10 : evaluation.accuracy,
      complexity: evaluation.complexity,
      reason,
      ...(fusion ? { fusion } : {}),
      ...(same ? { evolution: same } : {}),
    })
  }

  if (marks.length) {
    for (const group of groups) {
      const [mark] = group
      const element = elementForKind(mark.kind)!
      const fusion = fusionByMark.get(mark.id)
      if (fusion?.fusedElement) {
        const definition = fusionMagic[fusion.fusedElement]
        add(mark, fusion.fusedElement, { name: definition.name, form: fusion.primary ? elementalMagic[fusion.primary].form : definition.form },
          { rule: fusion.primary ? 'containment' : 'fusion', markId: mark.id }, group, fusion)
      } else {
        const same = evolution.byMark.get(mark.id)!
        const definition = elementalMagic[element]
        const upgraded = same.stage === 1 ? definition : { ...definition, name: evolvedMagic[element][same.stage - 2].name }
        add(mark, same.element, upgraded, {
          rule: same.result === 'independent' ? 'element-mark' : same.result, markId: mark.id,
        }, group, undefined, same)
      }
    }
  } else {
    for (const shape of shapes) {
      if (connectors.has(shape.id)) continue
      add(shape, 'neutral', neutralMagic[shape.kind] ?? neutralMagic.unknown, { rule: 'neutral-shape', markId: shape.id })
    }
  }
  if (groups.length) {
    const largest = groups.reduce((max, [mark]) => Math.max(max, span(mark)), 0)
    for (const [i, group] of groups.entries()) {
      const spell = spells[i]
      const members = spell.evolution?.concentration ? group.slice(0, 1)
        : group.filter(mark => !spell.evolution?.tracedShapeIds.includes(mark.id))
      const center = members.reduce((sum, mark) => ({ x: sum.x + mark.center.x, y: sum.y + mark.center.y }), { x: 0, y: 0 })
      spell.launch = {
        position: groups.length === 1 ? { x: 0, y: 0 } : {
          x: center.x / members.length / sheet.width - 0.5,
          y: center.y / members.length / sheet.height - 0.5,
        },
        sizeScale: groups.length === 1 ? 1 : Math.max(0.52, (span(group[0]) / largest) ** 0.62),
      }
    }
  }

  const usedStrokes = new Set(shapes.filter(shape => used.has(shape.id)).flatMap(shape => shape.strokeIds))
  const unusedShapeIds = shapes.filter(shape => !used.has(shape.id)).map(shape => shape.id)
  const rejected = new Set(resolved.reasons.map(item => item.shapeId))
  const unusedReasons: Rejection[] = [
    ...resolved.reasons.filter(item => !used.has(item.shapeId)),
    ...unusedShapeIds.filter(id => !rejected.has(id)).map(shapeId => ({ shapeId, reason: 'no-applicable-role' as const })),
  ]
  const result = calculateCombat(spells.map(spell => {
    const primaryIds = spell.fusion?.shapeIds ?? spell.evolution?.sourceShapeIds ?? [spell.reason.markId]
    const relevant = spell.shapeIds.filter(id => !spell.evolution?.tracedShapeIds.includes(id))
    const scores = relevant.flatMap(id => {
      const score = accuracy.get(id)
      return score === undefined ? [] : [score]
    })
    const ownsPaper = relevant.length === shapes.length
    const componentAccuracy = scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : null
    const normalizedSpan = Math.max(...primaryIds.map(id => span(shapeById.get(id)!))) / Math.min(sheet.width, sheet.height)
    return {
      ...spell,
      accuracy: ownsPaper ? evaluation.accuracy : componentAccuracy,
      normalizedSpan,
      barrierSpan: spell.barrierShape && Math.sqrt(spell.barrierShape.width * spell.barrierShape.height),
      complexity: evaluation.complexity * relevant.length / Math.max(1, shapes.length),
      concentrationCount: spell.evolution?.concentration ? spell.evolution.effectiveCount : 1,
      extraWeights: spell.evolution?.diminishing.weights,
    }
  }), sheet.strokes.length > 0)

  return {
    spells: spells.map((spell, i): BasicMagic => ({ ...spell, combat: result.stats[i] })),
    activation: result.activation,
    paperOutput: result.paperOutput,
    fusionDecisions: decisions,
    evolutionDecisions: evolution.decisions,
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
