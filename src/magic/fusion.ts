import type { Shape } from '../recognition/recognize.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import { elementForKind, type BaseElement, type FusionElement } from './definitions.ts'
import { sameElementRelation } from './evolution.ts'

const recipes = {
  'fire:water': 'steam', 'fire:wind': 'lightning', 'fire:earth': 'lava',
  'water:wind': 'ice', 'water:earth': 'plant', 'wind:earth': 'sand',
} as const satisfies Record<string, FusionElement>

const elementOrder: BaseElement[] = ['fire', 'water', 'wind', 'earth']
const fusionSettings = { closedInteriorFraction: 0.14, windInteriorFraction: 0.22 }

type Pair = RelationAnalysis['relations'][number]
type Evidence = 'containment' | 'closed-overlap' | 'wind-through-interior' | 'coincident' | 'open-overlap' | 'tracing' | 'slight-contact'

function classifyPair(pair: Pair, marks: [Shape, Shape]): Evidence {
  if (marks[0].kind === marks[1].kind) {
    const element = elementForKind(marks[0].kind)!
    const same = sameElementRelation(pair, element)
    return same === 'overlap' ? element === 'wind' ? 'open-overlap' : 'closed-overlap' : same
  }
  if (pair.contains) return 'containment'
  if (pair.overlap === 'coincident') return 'coincident'

  const wind = marks.findIndex(mark => mark.kind === 'wave')
  if (wind !== -1 && marks[1 - wind].outline) {
    const reachesInterior = pair.interior.endpoints[wind].some(gap => gap > 0)
    if (pair.interior.fractions[wind] >= fusionSettings.windInteriorFraction &&
        (pair.intersections.length >= 2 || pair.intersections.length === 1 && reachesInterior)) {
      return 'wind-through-interior'
    }
  } else if (wind === -1 && pair.intersections.length >= 2 &&
      Math.max(...pair.interior.fractions) >= fusionSettings.closedInteriorFraction) {
    return 'closed-overlap'
  }
  return 'slight-contact'
}

interface PairEvidence {
  shapeIds: [string, string]
  reason: Evidence
  intersectionCount: number
  contactCount: number
  interior: Pair['interior']
  containingShapeId: string | null
}

export interface FusionDecision {
  result: 'fusion' | 'containment' | 'independent'
  sourceElements: BaseElement[]
  fusedElement: FusionElement | null
  primary: BaseElement | null
  secondary: BaseElement | null
  shapeIds: string[]
  commonBorderIds: string[]
  evidence: PairEvidence[]
  independentReason: 'same-element' | 'three-or-more-marks' | 'slight-contact' | 'shared-border-only' | 'separate' | 'single-mark' | null
}

export function resolveFusion(shapes: Shape[], marks: Shape[], structure: RelationAnalysis) {
  const markById = new Map(marks.map(mark => [mark.id, mark]))
  const shapeById = new Map(shapes.map(shape => [shape.id, shape]))
  const neighbors = new Map(marks.map(mark => [mark.id, new Set<string>()]))
  const evidenceByMark = new Map(marks.map(mark => [mark.id, [] as PairEvidence[]]))
  const bordersByMark = new Map(marks.map(mark => [mark.id, new Set<string>()]))
  const marksByBorder = new Map<string, Set<string>>()
  for (const pair of structure.relations) {
    const [a, b] = pair.ids.map(id => markById.get(id))
    if (a && b) {
      const reason = classifyPair(pair, [a, b])
      const evidence: PairEvidence = {
        shapeIds: pair.ids, reason, intersectionCount: pair.intersections.length,
        contactCount: pair.contacts.length, interior: pair.interior, containingShapeId: pair.contains ?? null,
      }
      evidenceByMark.get(a.id)!.push(evidence)
      evidenceByMark.get(b.id)!.push(evidence)
      if (reason !== 'slight-contact') {
        neighbors.get(a.id)!.add(b.id)
        neighbors.get(b.id)!.add(a.id)
      }
    } else if (pair.contains) {
      const border = shapeById.get(pair.contains)!
      const child = pair.ids.find(id => id !== border.id)!
      if (!markById.has(child) || !['circle', 'ellipse', 'quadrilateral'].includes(border.kind)) continue
      bordersByMark.get(child)!.add(border.id)
      const children = marksByBorder.get(border.id) ?? new Set<string>()
      children.add(child)
      marksByBorder.set(border.id, children)
    }
  }

  const decisions: FusionDecision[] = []
  const fusionByMark = new Map<string, FusionDecision>()
  const seen = new Set<string>()
  for (const mark of marks) {
    if (seen.has(mark.id)) continue
    const component = [mark.id]
    seen.add(mark.id)
    for (const id of component) {
      for (const other of neighbors.get(id)!) {
        if (seen.has(other)) continue
        component.push(other)
        seen.add(other)
      }
    }
    const element = (id: string) => elementForKind(markById.get(id)!.kind)!
    component.sort((a, b) => elementOrder.indexOf(element(a)) - elementOrder.indexOf(element(b)) || a.localeCompare(b))
    const sourceElements = component.map(element)
    const nearbyEvidence = [...new Set(component.flatMap(id => evidenceByMark.get(id)!))]
    const commonBorderIds = [...bordersByMark.get(component[0])!].filter(id => component.length === 1
      ? marksByBorder.get(id)!.size > 1
      : component.every(markId => bordersByMark.get(markId)!.has(id)))
    const recipe = sourceElements.join(':') as keyof typeof recipes
    const fusedElement = component.length === 2 ? recipes[recipe] ?? null : null
    const evidence = component.length === 1 ? nearbyEvidence
      : nearbyEvidence.filter(pair => pair.shapeIds.every(id => component.includes(id)))
    const containingShapeId = fusedElement
      ? evidence.find(pair => pair.reason === 'containment')?.containingShapeId
      : null
    const primary = containingShapeId ? element(containingShapeId) : null
    const secondary = primary ? sourceElements.find(item => item !== primary)! : null
    const independentReason = fusedElement ? null
      : component.length > 1 && new Set(sourceElements).size === 1 ? 'same-element'
        : component.length > 2 ? 'three-or-more-marks'
          : evidence.length ? 'slight-contact'
            : commonBorderIds.length ? 'shared-border-only' : marks.length > 1 ? 'separate' : 'single-mark'
    const decision: FusionDecision = {
      result: primary ? 'containment' : fusedElement ? 'fusion' : 'independent',
      sourceElements, fusedElement, primary, secondary, shapeIds: component, commonBorderIds, evidence, independentReason,
    }
    decisions.push(decision)
    if (fusedElement) for (const id of component) fusionByMark.set(id, decision)
  }
  return { decisions, fusionByMark }
}
