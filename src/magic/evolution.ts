import type { Shape } from '../recognition/recognize.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import { elementForKind, evolvedMagic, type BaseElement, type EvolvedElement } from './definitions.ts'
import { evolutionSettings as settings } from './evolution-settings.ts'
import type { FusionDecision } from './fusion.ts'
import { span } from './trajectory.ts'

type Pair = RelationAnalysis['relations'][number]
type Relation = 'tracing' | 'containment' | 'overlap' | 'slight-contact'

export function sameElementRelation(pair: Pair, element: BaseElement): Relation {
  const ink = pair.inkCoverage
  if (ink && Math.min(...ink.tracing) >= settings.traceCoverage) return 'tracing'
  if (element !== 'wind') {
    if (pair.contains) return 'containment'
    if (pair.overlap === 'coincident' || (pair.intersections.length >= 2 &&
        Math.max(...pair.interior.fractions) >= settings.closedInteriorFraction)) return 'overlap'
  } else if (ink && ((pair.intersections.length >= 2 && Math.min(...ink.near) >= settings.windCrossingCoverage) ||
      (Math.min(...ink.near) >= settings.windSharedCoverage && Math.min(...ink.contact) >= settings.windCrossingCoverage))) {
    return 'overlap'
  }
  return 'slight-contact'
}

interface EvolutionEvidence {
  shapeIds: [string, string]
  relation: Relation
  intersections: number
  containingShapeId: string | null
  inkCoverage: Pair['inkCoverage']
  interior: Pair['interior']['fractions']
}

export interface EvolutionDecision {
  result: 'evolution' | 'concentration' | 'independent'
  baseElement: BaseElement
  element: BaseElement | EvolvedElement
  stage: 1 | 2 | 3
  anchorShapeId: string
  sourceShapeIds: string[]
  tracedShapeIds: string[]
  effectiveCount: number
  concentration: boolean
  diminishing: { extraCount: number; weights: number[] }
  evidence: EvolutionEvidence[]
  exclusions: { shapeId: string; reason: 'tracing' | 'mixed-elements' | 'group-overlap' | 'containment-priority' | 'slight-contact' | 'separate' }[]
}

const key = (a: string, b: string) => a < b ? a + ':' + b : b + ':' + a
const spatialOrder = (a: Shape, b: Shape) =>
  a.center.x - b.center.x || a.center.y - b.center.y || span(b) - span(a) || a.id.localeCompare(b.id)

export function resolveEvolution(marks: Shape[], structure: RelationAnalysis, fusionDecisions: FusionDecision[]) {
  const markById = new Map(marks.map(mark => [mark.id, mark]))
  const evidence = new Map<string, EvolutionEvidence>()
  for (const pair of structure.relations) {
    const [a, b] = pair.ids.map(id => markById.get(id))
    if (!a || !b || a.kind !== b.kind) continue
    evidence.set(key(a.id, b.id), {
      shapeIds: pair.ids, relation: sameElementRelation(pair, elementForKind(a.kind)!),
      containingShapeId: pair.contains ?? null, intersections: pair.intersections.length,
      inkCoverage: pair.inkCoverage, interior: pair.interior.fractions,
    })
  }
  const between = (a: Shape, b: Shape) => evidence.get(key(a.id, b.id))
  const decisions: EvolutionDecision[] = []
  const byMark = new Map<string, EvolutionDecision>()

  for (const component of fusionDecisions) {
    if (component.fusedElement) continue
    const mixed = new Set(component.sourceElements).size > 1
    const partitions: Shape[][] = []
    for (const mark of component.shapeIds.map(id => markById.get(id)!).sort(spatialOrder)) {
      const traced = partitions.find(group => group.every(other => between(mark, other)?.relation === 'tracing'))
      if (traced) traced.push(mark)
      else partitions.push([mark])
    }
    const unique = partitions.map(group => group[0])
    const aliases = new Map(partitions.map(([first, ...rest]) => [first.id, rest]))
    const emitted = new Set<string>()
    function record(group: Shape[], result: EvolutionDecision['result']) {
      const [anchor] = group
      const baseElement = elementForKind(anchor.kind)!
      const stage = result === 'evolution' ? group.length === 2 ? 2 : 3 : 1
      const traced = group.flatMap(mark => aliases.get(mark.id)!)
      const ids = [...group, ...traced].map(mark => mark.id)
      const related = new Set(group.flatMap(a => unique.flatMap(b => {
        const relation = between(a, b)
        return relation ? [relation] : []
      })))
      for (const mark of group) {
        for (const alias of aliases.get(mark.id)!) related.add(between(mark, alias)!)
      }
      const extraCount = stage === 3 ? group.length - 3 : 0
      const exclusions: EvolutionDecision['exclusions'] = traced.map(mark => ({ shapeId: mark.id, reason: 'tracing' }))
      if (mixed) {
        for (const mark of unique) if (!group.includes(mark)) exclusions.push({ shapeId: mark.id, reason: 'mixed-elements' })
      } else {
        for (const mark of unique) {
          if (group.includes(mark)) continue
          const neighbors = group.map(member => between(member, mark)?.relation)
          const reason = neighbors.includes('overlap') ? 'group-overlap'
            : neighbors.includes('containment') ? 'containment-priority'
              : neighbors.includes('slight-contact') ? 'slight-contact' : 'separate'
          exclusions.push({ shapeId: mark.id, reason })
        }
        if (group.length === 1 && unique.length === 1) {
          for (const pair of component.evidence) {
            const other = pair.shapeIds.find(id => id !== anchor.id)
            if (other && pair.reason === 'slight-contact') {
              exclusions.push({ shapeId: other, reason: 'slight-contact' })
              const entry = evidence.get(key(anchor.id, other))
              if (entry) related.add(entry)
            }
          }
        }
      }
      const decision: EvolutionDecision = {
        result, baseElement, element: stage === 1 ? baseElement : evolvedMagic[baseElement][stage - 2].element,
        stage, anchorShapeId: anchor.id, sourceShapeIds: group.map(mark => mark.id), tracedShapeIds: traced.map(mark => mark.id),
        effectiveCount: group.length, concentration: result === 'concentration',
        diminishing: { extraCount, weights: Array.from({ length: extraCount }, (_, i) => settings.extraWeightDecay ** (i + 1)) },
        evidence: [...related], exclusions,
      }
      decisions.push(decision)
      for (const id of ids) byMark.set(id, decision)
      for (const mark of group) emitted.add(mark.id)
    }

    if (!mixed) {
      // Consume containment first. Sorting by number of descendants puts an
      // outer contour ahead of all of its nested contours.
      const contents = new Map(unique.map(a => [a.id, unique.filter(b => {
        const pair = between(a, b)
        return pair?.relation === 'containment' && pair.containingShapeId === a.id
      })]))
      for (const outer of [...unique].sort((a, b) => contents.get(b.id)!.length - contents.get(a.id)!.length ||
          span(b) - span(a) || spatialOrder(a, b))) {
        if (emitted.has(outer.id)) continue
        const inner = contents.get(outer.id)!.filter(mark => !emitted.has(mark.id))
        if (inner.length) record([outer, ...inner], 'concentration')
      }
    }

    // A member must substantially overlap every member already in the group.
    // A chain of overlaps cannot promote its endpoints together.
    for (const mark of unique) {
      if (emitted.has(mark.id)) continue
      const group = [mark]
      if (!mixed) {
        for (const candidate of unique) {
          if (candidate === mark || emitted.has(candidate.id)) continue
          if (group.every(member => between(member, candidate)?.relation === 'overlap')) group.push(candidate)
        }
      }
      record(group, group.length > 1 ? 'evolution' : 'independent')
    }
  }

  return { decisions, byMark }
}
