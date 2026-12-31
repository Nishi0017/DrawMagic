import { evolutionSettings } from '../magic/evolution-settings.ts'
import type { Sheet, Stroke } from '../parchment/sheet.ts'
import type { Shape } from '../recognition/recognize.ts'
import { distance, type Point } from '../recognition/geometry.ts'
import { boxesMeet, contourMeet, encloses, pointGap, samplesAlong, signedGap, tracePath, type Trace } from './contours.ts'
import { relationSettings as s } from './settings.ts'

type Pair = [string, string]

type PairGeometry = {
  ids: Pair
  contains?: string
  concentric: boolean
  overlap: 'partial' | 'coincident' | null
  intersections: Point[]
  contacts: Point[]
  inkCoverage?: { tracing: [number, number]; near: [number, number]; contact: [number, number] }
  interior: { fractions: [number, number]; endpoints: [[number, number], [number, number]] }
}

interface Element {
  shape: Shape
  strokes: Stroke[]
  trace: Trace
  samples: Point[]
}

// Compute relative metrics on demand for any pair, including disjoint roots.
export function relativePlacement(a: Shape, b: Shape, paper: Pick<Sheet, 'width' | 'height'>) {
  const dx = b.center.x - a.center.x, dy = b.center.y - a.center.y
  const gap = Math.hypot(dx, dy)
  const span = Math.max(a.size.width, a.size.height)
  return {
    dx, dy, distance: gap, paperDistance: gap / Math.min(paper.width, paper.height),
    angle: gap === 0 ? null : Math.atan2(dy, dx),
    widthRatio: a.size.width ? b.size.width / a.size.width : null,
    heightRatio: a.size.height ? b.size.height / a.size.height : null,
    sizeRatio: span ? Math.max(b.size.width, b.size.height) / span : null,
  }
}

function compare(a: Element, b: Element, tolerance: number): PairGeometry {
  const { trace: ta } = a, { trace: tb } = b
  const signedA = a.samples.map(p => signedGap(p, tb))
  const signedB = b.samples.map(p => signedGap(p, ta))
  const near = (gaps: number[], factor = 1) => gaps.filter(value => Math.abs(value) <= tolerance * factor).length / gaps.length
  const interior = (gaps: number[]) => gaps.filter(value => value > tolerance).length / gaps.length
  const inside = (gaps: number[]) => gaps.some(value => value > tolerance)
  const outside = (gaps: number[]) => gaps.some(value => value < -tolerance)
  const duplicate = ta.closed === tb.closed && a.shape.kind !== 'dot' && b.shape.kind !== 'dot' &&
    Math.min(ta.scale, tb.scale) >= Math.max(ta.scale, tb.scale) * s.coincidentSize &&
    near(signedA) >= s.coincidentCoverage && near(signedB) >= s.coincidentCoverage
  const pair: PairGeometry = {
    ids: [a.shape.id, b.shape.id], concentric: false,
    overlap: duplicate ? 'coincident' : null, intersections: [], contacts: [],
    interior: {
      fractions: [interior(signedA), interior(signedB)],
      endpoints: [[signedA[0], signedA.at(-1)!], [signedB[0], signedB.at(-1)!]],
    },
  }
  if (a.shape.kind === b.shape.kind && ['triangle-up', 'droplet', 'diamond', 'wave'].includes(a.shape.kind)) {
    pair.inkCoverage = {
      tracing: [near(signedA, evolutionSettings.traceTolerance), near(signedB, evolutionSettings.traceTolerance)],
      near: [near(signedA, evolutionSettings.windNearTolerance), near(signedB, evolutionSettings.windNearTolerance)],
      contact: [near(signedA), near(signedB)],
    }
  }
  if (duplicate) return pair

  const canContain = (outer: Trace, inner: Trace, gaps: number[]) => outer.closed && outer.simple &&
    outer.area > inner.area * (1 + s.parentAreaMargin) && encloses(outer.box, inner.box, tolerance) &&
    inside(gaps) && !outside(gaps) &&
    inner.segments.every(edge => signedGap(edge.a, outer) >= -tolerance &&
      signedGap({ x: (edge.a.x + edge.b.x) / 2, y: (edge.a.y + edge.b.y) / 2 }, outer) >= -tolerance)
  if (canContain(ta, tb, signedB)) pair.contains = a.shape.id
  if (canContain(tb, ta, signedA)) pair.contains = b.shape.id

  const { intersections, contacts } = contourMeet(ta, tb, tolerance)
  const straddles = (gaps: number[]) => inside(gaps) && outside(gaps)
  const crosses = ta.closed || tb.closed ? straddles(signedA) || straddles(signedB) : intersections.length > 0
  if (!pair.contains && crosses && intersections.length) {
    pair.intersections = intersections
    if (ta.closed && tb.closed) pair.overlap = 'partial'
  } else {
    pair.contacts = contacts.length ? contacts : intersections
    if (!ta.closed && !tb.closed && near(signedA) >= s.partialStrokeCoverage &&
        near(signedB) >= s.partialStrokeCoverage) pair.overlap = 'partial'
  }
  const round = (shape: Shape) => shape.kind === 'circle' || shape.kind === 'ellipse'
  pair.concentric = Boolean(pair.contains) && round(a.shape) && round(b.shape) &&
    distance(a.shape.center, b.shape.center) <= Math.max(tolerance, Math.min(ta.scale, tb.scale) * s.concentricOffset)
  return pair
}

interface Connection {
  shapeId: string
  kind: 'straight' | 'curve'
  strokeIds: number[]
  attachment: [Point, Point]
}

interface Edge {
  id: string
  endpoints: Pair
  multiplicity: 'single' | 'multiple'
  lines: Connection[]
}

interface HierarchyNode {
  id: string
  parentId: string | null
  depth: number
  rawParentId: string | null
  rawDepth: number
  foldedInto: string | null
  childIds: string[]
}

function hierarchy(elements: Element[], pairs: PairGeometry[]) {
  const nodes = new Map<string, HierarchyNode>()
  const parents = new Map<string, string>()
  const areas = new Map(elements.map(({ shape, trace }) => [shape.id, trace.area]))
  for (const pair of pairs) {
    const parent = pair.contains
    if (!parent || !areas.has(parent)) continue
    const child = pair.ids.find(id => id !== parent)!
    if (!areas.has(child)) continue
    const current = parents.get(child)
    if (!current || areas.get(parent)! < areas.get(current)!) parents.set(child, parent)
  }
  const ordered = [...elements].sort((a, b) => b.trace.area - a.trace.area)
  for (const { shape } of ordered) {
    const rawParent = nodes.get(parents.get(shape.id) ?? '')
    const rawDepth = (rawParent?.rawDepth ?? 0) + 1
    const depth = Math.min(rawDepth, s.maxDepth)
    const foldedInto = rawDepth > s.maxDepth ? rawParent!.foldedInto ?? rawParent!.id : null
    // Overflow nodes are siblings at layer three. Their original path and
    // aggregation target are retained independently of the capped tree.
    const parentId = rawDepth > s.maxDepth ? nodes.get(foldedInto!)!.parentId : rawParent?.id ?? null
    nodes.set(shape.id, { id: shape.id, parentId, depth, rawDepth, foldedInto, rawParentId: rawParent?.id ?? null, childIds: [] })
  }
  for (const node of nodes.values()) {
    if (node.parentId) nodes.get(node.parentId)!.childIds.push(node.id)
  }
  const orderedNodes = elements.map(element => nodes.get(element.shape.id)!)
  return { maxDepth: s.maxDepth, roots: orderedNodes.filter(node => !node.parentId).map(node => node.id), nodes: orderedNodes }
}

function findConnections(elements: Element[], neighbors: Map<string, Element[]>, paperTolerance: number) {
  const used = new Set<string>()
  const edges = new Map<string, Edge>()
  for (const { shape, trace } of elements) {
    if (trace.closed || shape.kind === 'wave' || !trace.simple || !trace.segments.length) continue
    const start = trace.points[0], end = trace.points.at(-1)!
    if (trace.length > distance(start, end) * s.maxConnectorTravel) continue
    const candidates = (neighbors.get(shape.id) ?? []).filter(item => item.trace.closed || item.shape.kind === 'dot' || item.shape.kind === 'wave')
    const limit = (target: Trace) => Math.min(paperTolerance, (target.scale || trace.scale) * s.shapeTolerance) * s.endpointReach
    function attachment(point: Point) {
      const ranked = candidates.map(candidate => ({ candidate, gap: pointGap(point, candidate.trace) }))
        .filter(({ candidate, gap }) => gap <= limit(candidate.trace))
        .sort((a, b) => a.gap - b.gap)
      const [first, second] = ranked
      if (!first || second && second.gap - first.gap <= limit(first.candidate.trace) * s.endpointAmbiguity) return
      return first.candidate
    }
    const from = attachment(start), to = attachment(end)
    if (!from || !to || from === to) continue
    const path = samplesAlong(trace)
    // A connector may touch a rim near its ends, but may not traverse a target
    // or enter another shape on the way. A shared outer container is allowed.
    if (candidates.some(candidate => {
      if (!candidate.trace.closed) return false
      const gaps = path.map(point => signedGap(point, candidate.trace))
      const margin = limit(candidate.trace)
      const deepInside = gaps.some(gap => gap > margin)
      if (candidate === from || candidate === to) return deepInside
      return deepInside && gaps.some(gap => gap < -margin)
    })) continue
    const endpoints: Pair = [from.shape.id, to.shape.id]
    const positions: [Point, Point] = [{ x: start.x, y: start.y }, { x: end.x, y: end.y }]
    if (endpoints[0] > endpoints[1]) {
      endpoints.reverse()
      positions.reverse()
    }
    const key = endpoints.join(':')
    const edge = edges.get(key) ?? { id: `edge-${key}`, endpoints, multiplicity: 'single', lines: [] }
    edge.lines.push({ shapeId: shape.id, kind: shape.kind === 'line' ? 'straight' : 'curve', strokeIds: shape.strokeIds, attachment: positions })
    if (edge.lines.length > 1) edge.multiplicity = 'multiple'
    used.add(shape.id)
    edges.set(key, edge)
  }
  return { edges: [...edges.values()], used }
}

function equalStrokes(a: Stroke[], b: Stroke[]) {
  return a.length === b.length && a.every((stroke, i) => stroke.id === b[i].id &&
    stroke.points.length === b[i].points.length &&
    stroke.points.every((p, j) => p.x === b[i].points[j].x && p.y === b[i].points[j].y))
}

export function createRelationAnalyzer() {
  let previousPaper: Pick<Sheet, 'width' | 'height'> | undefined
  let previousElements = new Map<string, Element>()
  let previousPairs = new Map<string, PairGeometry>()

  return (sheet: Sheet, shapes: Shape[]) => {
    const margin = Math.min(sheet.width, sheet.height) * s.paperTolerance
    if (sheet.width !== previousPaper?.width || sheet.height !== previousPaper.height) {
      previousElements.clear()
      previousPairs.clear()
    }
    previousPaper = { width: sheet.width, height: sheet.height }

    const strokeIndex = new Map(sheet.strokes.map((stroke, index) => [stroke.id, { stroke, index }]))
    const elements = shapes.map(shape => {
      const strokes = shape.strokeIds.map(id => strokeIndex.get(id)!.stroke)
      const old = previousElements.get(shape.id)
      if (old && old.shape.kind === shape.kind && Boolean(old.shape.outline) === Boolean(shape.outline) && equalStrokes(old.strokes, strokes)) {
        return { shape, strokes, trace: old.trace, samples: old.samples }
      }
      const trace = tracePath(shape.outline ?? strokes.flatMap(stroke => stroke.points), Boolean(shape.outline), margin)
      return { shape, strokes, trace, samples: samplesAlong(trace) }
    })
    const nextPairs = new Map<string, PairGeometry>()
    const neighbors = new Map(elements.map(element => [element.shape.id, [] as Element[]]))
    const sweep = [...elements].sort((a, b) => a.trace.box.minX - b.trace.box.minX)
    const reach = margin * s.endpointReach
    let reusedPairs = 0
    for (let i = 0; i < sweep.length; i++) {
      for (let j = i + 1; j < sweep.length; j++) {
        const a = sweep[i], b = sweep[j]
        if (b.trace.box.minX > a.trace.box.maxX + reach) break
        if (!boxesMeet(a.trace.box, b.trace.box, reach)) continue
        neighbors.get(a.shape.id)!.push(b)
        neighbors.get(b.shape.id)!.push(a)
        const [first, second] = a.shape.id < b.shape.id ? [a, b] : [b, a]
        const key = `${first.shape.id}:${second.shape.id}`
        const cached = previousPairs.get(key)
        if (cached && previousElements.get(first.shape.id)?.trace === first.trace &&
            previousElements.get(second.shape.id)?.trace === second.trace) {
          nextPairs.set(key, cached)
          reusedPairs++
        } else {
          const smaller = Math.min(a.trace.scale || b.trace.scale, b.trace.scale || a.trace.scale)
          nextPairs.set(key, compare(first, second, Math.min(margin, (smaller || margin) * s.shapeTolerance)))
        }
      }
    }
    previousElements = new Map(elements.map(element => [element.shape.id, element]))
    previousPairs = nextPairs
    const { edges, used } = findConnections(elements, neighbors, margin)
    const semanticElements = elements.filter(({ shape }) => !used.has(shape.id))
    const order = elements.map(({ shape, strokes }) => ({
      shapeId: shape.id,
      firstStrokeIndex: strokeIndex.get(strokes[0].id)!.index,
      lastStrokeIndex: strokeIndex.get(strokes.at(-1)!.id)!.index,
      startedAt: strokes[0].points[0].time,
      completedAt: shape.completedAt,
    }))
    const byId = new Map(shapes.map(shape => [shape.id, shape]))
    return {
      relations: [...nextPairs.values()].filter(p => p.contains || p.contacts.length || p.intersections.length || p.overlap)
        .map(pair => ({ ...pair, placement: relativePlacement(byId.get(pair.ids[0])!, byId.get(pair.ids[1])!, sheet) })),
      hierarchy: hierarchy(semanticElements, [...nextPairs.values()]),
      connections: { nodeIds: semanticElements.map(element => element.shape.id), edges, connectorShapeIds: [...used] },
      order: {
        strokeIds: sheet.strokes.map(stroke => stroke.id),
        started: [...order].sort((a, b) => a.firstStrokeIndex - b.firstStrokeIndex).map(item => item.shapeId),
        completed: [...order].sort((a, b) => a.lastStrokeIndex - b.lastStrokeIndex).map(item => item.shapeId),
        shapes: order,
      },
      stats: { candidatePairs: nextPairs.size, reusedPairs },
    }
  }
}

export type RelationAnalysis = ReturnType<ReturnType<typeof createRelationAnalyzer>>
