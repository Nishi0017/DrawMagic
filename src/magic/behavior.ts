import type { MagicEvaluation } from '../evaluation/evaluate.ts'
import type { Sheet } from '../parchment/sheet.ts'
import { distance, segmentDistance, type Point } from '../recognition/geometry.ts'
import type { Shape } from '../recognition/recognize.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import { signedGap, tracePath } from '../relations/contours.ts'
import { behaviorSettings as s } from './behavior-settings.ts'
import { anchorAllowance, describeTrajectory, rayPath, span, type Trajectory } from './trajectory.ts'

type Role = 'ring' | 'speed' | 'barrier' | 'blast' | 'suction' | 'straight' | 'curve' | 'shot'
type Reason = 'ambiguous-owner' | 'barrier-priority' | 'parallel-selected' | 'trajectory-selected' |
  'same-ring' | 'nonconcentric-ring' | 'ring-limit' | 'shot-limit' | 'same-role' | 'connector-reserved' |
  'no-applicable-role' | 'aid-limit'

export interface Rejection { shapeId: string; markId?: string; reason: Reason }

interface Candidate {
  mark: Shape
  role: Role
  priority: number
  proximity: number
  shape: Shape
  path?: readonly Point[]
  via?: string
}

interface Shot {
  shapeId: string | null
  offset: Point
  position: Point
  relativeSize: number | null
}

export interface MagicBehavior {
  delivery: 'projectile' | 'laser' | 'barrier'
  effects: { kind: 'blast' | 'suction'; trigger: 'impact' | 'deployment'; sourceShapeId: string }[]
  aids: ('homing' | 'penetration' | 'multi-shot')[]
  trajectory: Trajectory | null
  homingTrajectory: Trajectory | null
  shots: Shot[]
  shotLimit: number
  omittedShotCount: number
  outer: {
    circleLayers: number
    greatMagicCandidate: boolean
    bonuses: ('power' | 'speed' | 'durability')[]
    shapeIds: string[]
  }
  applications: { role: Role | 'penetrating-laser'; shapeIds: string[] }[]
}

const pairKey = (a: string, b: string) => a < b ? `${a}:${b}` : `${b}:${a}`

export function resolveBehaviors(
  sheet: Sheet,
  shapes: Shape[],
  marks: Shape[],
  structure: RelationAnalysis,
  evaluation: MagicEvaluation,
  maxShots: number = s.maxShots,
  groups: Shape[][] = marks.map(mark => [mark]),
) {
  const options = Math.max(1, Math.floor(Number.isFinite(maxShots) ? maxShots : s.maxShots))
  const paperSize = Math.min(sheet.width, sheet.height)
  const connectors = new Set(structure.connections.connectorShapeIds)
  const strokes = new Map(sheet.strokes.map(stroke => [stroke.id, stroke.points]))
  const shapeById = new Map(shapes.map(shape => [shape.id, shape]))
  const qualities = new Map(evaluation.shapes.map(shape => [shape.shapeId, shape.metrics]))
  const pairs = new Map(structure.relations.map(relation => [pairKey(...relation.ids), relation]))
  const relation = (a: Shape, b: Shape) => pairs.get(pairKey(a.id, b.id))
  const markIds = new Set(marks.map(mark => mark.id))
  const groupByMark = new Map(groups.flatMap(group => group.map(mark => [mark.id, group] as const)))
  const ownerOf = (mark: Shape) => groupByMark.get(mark.id)![0].id
  const reasons: Rejection[] = []
  const behavior = new Map<string, MagicBehavior>()
  const owned = new Map<string, Candidate[]>()
  const used = new Set<string>()
  if (!marks.length) {
    for (const id of connectors) reject(id, 'connector-reserved')
    return { behavior, reasons }
  }
  const allPaths = new Map<string, readonly Point[]>()
  const pathOf = (shape: Shape) => {
    let path = allPaths.get(shape.id)
    if (!path) {
      path = shape.strokeIds.flatMap(id => strokes.get(id) ?? [])
      allPaths.set(shape.id, path)
    }
    return path
  }

  const contours = new Map(marks.map(mark => [mark.id, tracePath(
    mark.outline ?? pathOf(mark), Boolean(mark.outline), anchorAllowance(mark, paperSize),
  )]))
  const markGap = (point: Point, mark: Shape) => signedGap(point, contours.get(mark.id)!)

  function reject(shapeId: string, reason: Reason, markId?: string) {
    reasons.push({ shapeId, reason, markId })
  }

  const container = new Map(structure.hierarchy.nodes.map(node => [node.id, node.rawParentId]))
  const outerMarks = new Map<string, Shape[]>()
  for (const entry of structure.relations) {
    if (!entry.contains) continue
    const child = entry.ids.find(id => id !== entry.contains)!
    if (!markIds.has(child)) continue
    const contained = outerMarks.get(entry.contains) ?? []
    contained.push(shapeById.get(child)!)
    outerMarks.set(entry.contains, contained)
  }

  // Keep only explicit edges joining an elemental mark to an effect motif.
  const linkedMotifs = new Map<string, { mark: Shape; via: string }[]>()
  const claimedLinks = new Map<string, Set<string>>()
  function link(motif: Shape, mark: Shape, via: string) {
    const links = linkedMotifs.get(motif.id) ?? []
    if (!links.some(item => item.mark === mark && item.via === via)) links.push({ mark, via })
    linkedMotifs.set(motif.id, links)
    const claims = claimedLinks.get(via) ?? new Set<string>()
    claims.add(pairKey(motif.id, ownerOf(mark)))
    claimedLinks.set(via, claims)
  }
  for (const edge of structure.connections.edges) {
    const nodes = edge.endpoints.map(id => shapeById.get(id)!)
    const mark = nodes.find(shape => markIds.has(shape.id))
    const motif = nodes.find(shape => shape.kind === 'star' || shape.kind === 'spiral')
    if (mark && motif) for (const line of edge.lines) link(motif, mark, line.shapeId)
  }

  // The connection graph does not target spirals. For an open spiral,
  // accept a tip-to-tip link only when its own endpoint is near the line tip.
  const openMotifs = shapes.filter(shape => shape.kind === 'spiral')
  const rays = new Map<string, { mark: Shape; path: NonNullable<ReturnType<typeof rayPath>> }[]>()
  for (const shape of shapes) {
    if (markIds.has(shape.id) || connectors.has(shape.id) || shape.outline ||
        !['line', 'unknown'].includes(shape.kind)) continue
    const path = pathOf(shape)
    const anchors = marks.flatMap(mark => {
      const box = mark.bounds, other = shape.bounds, pad = anchorAllowance(mark, paperSize)
      if (other.maxX < box.minX - pad || other.minX > box.maxX + pad ||
          other.maxY < box.minY - pad || other.minY > box.maxY + pad) return []
      if ((relation(mark, shape)?.intersections.length ?? 0) > 1) return []
      const trajectory = rayPath(mark, path, paperSize, point => markGap(point, mark))
      return trajectory ? [{ mark, path: trajectory }] : []
    })
    rays.set(shape.id, anchors)
    for (const { mark, path: ray } of anchors) {
      const tip = ray.path.at(-1)!
      for (const motif of openMotifs) {
        const ink = pathOf(motif)
        if (ink.length < 2 || Math.abs(markGap(ink[0], mark)) < anchorAllowance(mark, paperSize) ||
            Math.abs(markGap(ink.at(-1)!, mark)) < anchorAllowance(mark, paperSize)) continue
        const allowance = Math.min(anchorAllowance(mark, paperSize), span(motif) * s.maxAnchorGap)
        if (Math.min(distance(tip, ink[0]), distance(tip, ink.at(-1)!)) <= allowance) link(motif, mark, shape.id)
      }
    }
  }

  function select(shape: Shape, candidates: Candidate[]) {
    if (!candidates.length) return
    // One candidate per owner, even when multiple connector strokes exist.
    candidates.sort((a, b) => b.priority - a.priority || a.proximity - b.proximity ||
      (a.via ? shapeById.get(a.via)!.order : -1) - (b.via ? shapeById.get(b.via)!.order : -1))
    const first = candidates[0]
    const owner = ownerOf(first.mark)
    const second = candidates.find(item => ownerOf(item.mark) !== owner)
    if (second && first.priority === second.priority &&
        second.proximity - first.proximity <= s.ambiguousOwnerMargin) {
      reject(shape.id, 'ambiguous-owner')
      return
    }
    const list = owned.get(owner) ?? []
    list.push(first)
    owned.set(owner, list)
  }

  for (const shape of shapes) {
    if (markIds.has(shape.id)) continue
    if (connectors.has(shape.id) || claimedLinks.has(shape.id)) {
      reject(shape.id, (claimedLinks.get(shape.id)?.size ?? 0) > 1 ? 'ambiguous-owner' : 'connector-reserved')
      continue
    }
    const enclosed = outerMarks.get(shape.id)
    const role = shape.kind === 'circle' ? 'ring' : shape.kind === 'ellipse' ? 'speed'
      : shape.kind === 'quadrilateral' ? 'barrier' : undefined
    if (enclosed && role) {
      select(shape, enclosed.map(mark => ({
        shape, mark, role, priority: 3, proximity: distance(mark.center, shape.center) / span(shape),
      })))
      continue
    }

    if (shape.kind === 'star' || shape.kind === 'spiral') {
      const effect = shape.kind === 'star' ? 'blast' : 'suction'
      const links = linkedMotifs.get(shape.id) ?? []
      const candidates: Candidate[] = links.filter(({ via }) => claimedLinks.get(via)?.size === 1).map(({ mark, via }) => ({
        shape, mark, via, role: effect, priority: 3, proximity: distance(mark.center, shape.center) / span(mark),
      }))
      for (const mark of marks) {
        const pair = relation(shape, mark)
        if (!pair?.contacts.length || pair.intersections.length || pair.overlap) continue
        if (shape.kind === 'spiral') {
          const path = pathOf(shape)
          const gap = Math.min(Math.abs(markGap(path[0], mark)), Math.abs(markGap(path.at(-1)!, mark)))
          if (gap > anchorAllowance(mark, paperSize)) continue
        }
        candidates.push({ shape, mark, role: effect, priority: 2, proximity: distance(mark.center, shape.center) / span(mark) })
      }
      select(shape, candidates)
      continue
    }

    if (shape.kind === 'circle') {
      select(shape, marks.flatMap(mark => {
        const size = span(shape) / span(mark), proximity = distance(mark.center, shape.center) / span(mark)
        if (size < s.minShotSize || size > s.maxShotSize || proximity > s.maxShotDistance) return []
        const group = groupByMark.get(mark.id)!
        if (group.some(member => {
          const pair = relation(shape, member)
          return pair?.contains || pair?.contacts.length || pair?.intersections.length || pair?.overlap ||
            markGap(shape.center, member) > -span(shape) * 0.4
        })) return []
        const scope = container.get(shape.id)
        if (scope && !(outerMarks.get(scope) ?? []).includes(mark) && scope !== container.get(mark.id)) return []
        return [{ shape, mark, role: 'shot', priority: scope ? 2 : 1, proximity }]
      }))
      continue
    }

    const score = qualities.get(shape.id)
    select(shape, (rays.get(shape.id) ?? []).flatMap<Candidate>(({ mark, path }) => {
      if (shape.kind === 'line' && path.bend < s.minBendForFittedLine) return [{ shape, mark, role: 'straight' as const, priority: 2, proximity: path.gap / span(mark), path: path.path }]
      if ((score?.smoothness ?? 0) < s.minCurveSmoothness || (score?.reversals ?? 0) < s.minCurveControl ||
          path.bend < s.minCurveBend) return []
      return [{ shape, mark, role: 'curve' as const, priority: 2, proximity: path.gap / span(mark), path: path.path }]
    }))
  }

  for (const group of groups) {
    const [mark] = group
    const groupSize = group.length === 1 ? span(mark) : Math.max(
      Math.max(...group.map(member => member.bounds.maxX)) - Math.min(...group.map(member => member.bounds.minX)),
      Math.max(...group.map(member => member.bounds.maxY)) - Math.min(...group.map(member => member.bounds.minY)),
    )
    const center = {
      x: group.reduce((sum, member) => sum + member.center.x, 0) / group.length,
      y: group.reduce((sum, member) => sum + member.center.y, 0) / group.length,
    }
    const candidates = owned.get(mark.id) ?? []
    const list = (role: Role) => candidates.filter(item => item.role === role)
      .sort((a, b) => a.proximity - b.proximity || a.shape.order - b.shape.order)
    const applications: MagicBehavior['applications'] = []
    const aids: MagicBehavior['aids'] = []
    function use(role: MagicBehavior['applications'][number]['role'], ...items: Candidate[]) {
      const ids = [...new Set(items.flatMap(item => item.via ? [item.shape.id, item.via] : [item.shape.id]))]
      for (const id of ids) used.add(id)
      applications.push({ role, shapeIds: ids })
    }
    function addAid(aid: MagicBehavior['aids'][number]) {
      if (aids.length >= s.maxAidKinds) return false
      aids.push(aid)
      return true
    }
    function one(role: Role) {
      const [first, ...rest] = list(role).sort((a, b) => span(a.shape) - span(b.shape) || a.shape.order - b.shape.order)
      for (const item of rest) reject(item.shape.id, 'same-role', mark.id)
      return first
    }

    const rings: Candidate[] = [], uniqueRings: Candidate[] = []
    for (const ring of list('ring').sort((a, b) => span(a.shape) - span(b.shape) || a.shape.order - b.shape.order)) {
      const same = uniqueRings.some(other => relation(ring.shape, other.shape)?.overlap === 'coincident' ||
        (!relation(ring.shape, other.shape)?.concentric && Math.abs(span(ring.shape) - span(other.shape)) / span(ring.shape) <= s.sameRingRadius &&
          distance(ring.shape.center, other.shape.center) <= span(other.shape) * s.concentricCenterGap))
      if (same) { reject(ring.shape.id, 'same-ring', mark.id); continue }
      if (uniqueRings.length && !uniqueRings.every(other => relation(ring.shape, other.shape)?.concentric)) {
        reject(ring.shape.id, 'nonconcentric-ring', mark.id)
        continue
      }
      uniqueRings.push(ring)
      if (rings.length >= s.maxCircleLayers) { reject(ring.shape.id, 'ring-limit', mark.id); continue }
      use('ring', ring)
      rings.push(ring)
    }
    const speed = one('speed'), barrier = one('barrier')
    if (speed) {
      if (barrier) reject(speed.shape.id, 'barrier-priority', mark.id)
      else use('speed', speed)
    }
    if (barrier) use('barrier', barrier)

    const straight = list('straight'), curves = list('curve'), satellites = list('shot')
    let trajectory: Trajectory | null = null
    let homingTrajectory: Trajectory | null = null
    let delivery: MagicBehavior['delivery'] = barrier ? 'barrier' : 'projectile'
    let shots: Shot[] = barrier ? [] : [{ shapeId: null, offset: { x: 0, y: 0 }, position: { x: 0, y: 0 }, relativeSize: null }]
    let omittedShotCount = 0
    if (barrier) {
      for (const item of [...straight, ...curves, ...satellites]) reject(item.shape.id, 'barrier-priority', mark.id)
    } else {
      const paths = straight.map(item => ({ item, trajectory: describeTrajectory(item.mark, item.path!, item.shape.id) }))
      let pair: typeof paths | undefined
      for (let i = 0; i < paths.length - 1 && !pair; i++) {
        for (let j = i + 1; j < paths.length; j++) {
          if (parallel(paths[i], paths[j])) {
            pair = [paths[i], paths[j]]
            break
          }
        }
      }
      function parallel(a: typeof paths[number], b: typeof paths[number]) {
        const va = a.trajectory.direction, vb = b.trajectory.direction
        if (va.x * vb.x + va.y * vb.y < Math.cos(s.parallelAngle)) return false
        const start = a.item.path![0], end = a.item.path!.at(-1)!
        const other = b.item.path!
        const spacing = Math.min(segmentDistance(other[0], start, end), segmentDistance(other.at(-1)!, start, end))
        return spacing >= Math.min(span(a.item.mark), span(b.item.mark)) * s.minParallelSpacing &&
          relation(a.item.shape, b.item.shape)?.overlap !== 'coincident'
      }
      const selected = pair && addAid('penetration') ? pair : paths.slice(0, 1)
      if (selected.length) {
        delivery = 'laser'
        trajectory = selected[0].trajectory
        use(selected.length > 1 ? 'penetrating-laser' : 'straight', ...selected.map(item => item.item))
        for (const trail of paths) if (!selected.includes(trail)) {
          reject(trail.item.shape.id, selected.length > 1 ? 'parallel-selected' : 'trajectory-selected', mark.id)
        }
      }
      if (curves.length) {
        const [first, ...rest] = curves
        if (addAid('homing')) {
          homingTrajectory = describeTrajectory(first.mark, first.path!, first.shape.id)
          trajectory ??= homingTrajectory
          use('curve', first)
          for (const item of rest) reject(item.shape.id, 'trajectory-selected', mark.id)
        } else for (const item of curves) reject(item.shape.id, 'aid-limit', mark.id)
      }
      if (satellites.length) {
        if (addAid('multi-shot')) {
          const kept = satellites.slice(0, options).sort((a, b) =>
            a.shape.center.x - b.shape.center.x || a.shape.center.y - b.shape.center.y)
          const overflow = satellites.slice(options)
          omittedShotCount = overflow.length
          for (const item of overflow) reject(item.shape.id, 'shot-limit', mark.id)
          const offsets = kept.map(item => ({ x: item.shape.center.x - center.x, y: item.shape.center.y - center.y }))
          const extent = Math.max(groupSize, ...offsets.flatMap(p => [Math.abs(p.x), Math.abs(p.y)]))
          shots = kept.map((item, i) => {
            const offset = offsets[i]
            use('shot', item)
            return { shapeId: item.shape.id, offset, position: { x: offset.x / extent, y: offset.y / extent },
              relativeSize: span(item.shape) / span(item.mark) }
          })
        } else for (const item of satellites) reject(item.shape.id, 'aid-limit', mark.id)
      }
    }

    const effects: MagicBehavior['effects'] = []
    for (const role of ['blast', 'suction'] as const) {
      const items = list(role)
      const item = items.find(candidate => !candidate.via || !used.has(candidate.via))
      for (const other of items) {
        if (other !== item) reject(other.shape.id, other.via && used.has(other.via) ? 'connector-reserved' : 'same-role', mark.id)
      }
      if (!item) continue
      use(role, item)
      effects.push({ kind: role, trigger: barrier ? 'deployment' : 'impact', sourceShapeId: item.shape.id })
    }
    behavior.set(mark.id, {
      delivery, effects, aids, trajectory, homingTrajectory, shots, shotLimit: options, omittedShotCount,
      outer: {
        circleLayers: rings.length,
        greatMagicCandidate: rings.length === s.maxCircleLayers,
        bonuses: [...(rings.length ? ['power' as const] : []), ...(speed && !barrier ? ['speed' as const] : []),
          ...(barrier ? ['durability' as const] : [])],
        shapeIds: [...rings.map(ring => ring.shape.id), ...(speed && !barrier ? [speed.shape.id] : []),
          ...(barrier ? [barrier.shape.id] : [])],
      },
      applications,
    })
  }
  return { behavior, reasons }
}
