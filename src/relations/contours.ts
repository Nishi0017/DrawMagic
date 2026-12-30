import { bounds, cross, distance, mix, resample, segmentDistance, simplify, type Point } from '../recognition/geometry.ts'
import { relationSettings as s } from './settings.ts'

export type Box = ReturnType<typeof bounds>
type Segment = { a: Point; b: Point; box: Box }

export interface Trace {
  points: Point[]
  segments: Segment[]
  box: Box
  scale: number
  area: number
  closed: boolean
  length: number
  simple: boolean
}

export function boxesMeet(a: Box, b: Box, pad: number) {
  return a.minX <= b.maxX + pad && b.minX <= a.maxX + pad &&
    a.minY <= b.maxY + pad && b.minY <= a.maxY + pad
}

export function encloses(outer: Box, inner: Box, pad: number) {
  return outer.minX <= inner.minX + pad && outer.minY <= inner.minY + pad &&
    outer.maxX >= inner.maxX - pad && outer.maxY >= inner.maxY - pad
}

export function tracePath(path: readonly Point[], closed: boolean, paperTolerance: number): Trace {
  const box = bounds(path)
  const scale = Math.max(box.maxX - box.minX, box.maxY - box.minY)
  const error = Math.min(scale * s.shapeTolerance, paperTolerance) * s.simplifyFraction
  // Keep the actual pen vertices on short traces. Bound the work for dense strokes.
  const points = path.length > s.samples ? resample(path, s.samples, closed) : [...path]
  const mid = Math.floor(points.length / 2)
  const corners = points.length < 3 ? points : closed
    ? [...simplify(points.slice(0, mid + 1), error).slice(0, -1),
      ...simplify([...points.slice(mid), points[0]], error).slice(0, -1)]
    : simplify(points, error)
  const segments = corners.flatMap((a, i) => {
    const b = corners[i + 1] ?? (closed ? corners[0] : undefined)
    return b && distance(a, b) > 0 ? [{ a, b, box: bounds([a, b]) }] : []
  })
  const area = closed ? Math.abs(segments.reduce((sum, { a, b }) => sum + a.x * b.y - b.x * a.y, 0)) / 2 : 0
  const length = segments.reduce((sum, { a, b }) => sum + distance(a, b), 0)
  const simple = segments.every((edge, i) => {
    for (let j = i + 2; j < segments.length; j++) {
      const other = segments[j]
      if (boxesMeet(edge.box, other.box, 0) && cross(edge.a, edge.b, other.a) * cross(edge.a, edge.b, other.b) < 0 &&
          cross(other.a, other.b, edge.a) * cross(other.a, other.b, edge.b) < 0) return false
    }
    return true
  })
  return { points, segments, box, area, scale, length, closed, simple }
}

function inPolygon(point: Point, trace: Trace) {
  let inside = false
  for (const { a, b } of trace.segments) {
    if ((a.y > point.y) !== (b.y > point.y) &&
      point.x < a.x + (b.x - a.x) * (point.y - a.y) / (b.y - a.y)) inside = !inside
  }
  return inside
}

export function pointGap(point: Point, trace: Trace) {
  let gap = trace.segments.length ? Infinity : distance(point, trace.points[0])
  for (const { a, b, box } of trace.segments) {
    if (point.x < box.minX - gap || point.x > box.maxX + gap || point.y < box.minY - gap || point.y > box.maxY + gap) continue
    gap = Math.min(gap, segmentDistance(point, a, b))
  }
  return gap
}

// Positive inside, negative outside; the magnitude is the boundary distance.
export function signedGap(point: Point, trace: Trace) {
  const gap = pointGap(point, trace)
  return trace.closed && inPolygon(point, trace) ? gap : -gap
}

export function samplesAlong(trace: Trace) {
  // Uniform samples cover gaps between sparse pen events, including long straight strokes.
  const path = trace.segments.map(segment => segment.a)
  if (!path.length) return trace.points
  if (!trace.closed) path.push(trace.segments.at(-1)!.b)
  return resample(path, s.samples, trace.closed)
}

export function contourMeet(a: Trace, b: Trace, tolerance: number) {
  const intersections: Point[] = [], contacts: Point[] = []
  function add(points: Point[], point: Point) {
    const radius = tolerance * (points === intersections ? s.intersectionMerge : 2)
    if (points.length < (points === intersections ? Infinity : s.maxContactPoints) && !points.some(other => distance(point, other) < radius)) points.push(point)
  }
  function near(point: Point, segment: Segment) {
    const dx = segment.b.x - segment.a.x, dy = segment.b.y - segment.a.y
    const t = ((point.x - segment.a.x) * dx + (point.y - segment.a.y) * dy) / (dx * dx + dy * dy)
    const projected = mix(segment.a, segment.b, Math.max(0, Math.min(1, t)))
    if (distance(point, projected) <= tolerance) add(contacts, mix(point, projected, 0.5))
  }
  for (const edge of a.segments) {
    for (const other of b.segments) {
      if (!boxesMeet(edge.box, other.box, tolerance)) continue
      const rx = edge.b.x - edge.a.x, ry = edge.b.y - edge.a.y
      const sx = other.b.x - other.a.x, sy = other.b.y - other.a.y
      const det = rx * sy - ry * sx
      if (det !== 0) {
        const qx = other.a.x - edge.a.x, qy = other.a.y - edge.a.y
        const t = (qx * sy - qy * sx) / det, u = (qx * ry - qy * rx) / det
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
          const point = mix(edge.a, edge.b, t)
          add(intersections, point)
        }
      }
      near(edge.a, other)
      near(edge.b, other)
      near(other.a, edge)
      near(other.b, edge)
    }
  }
  if (!a.segments.length && pointGap(a.points[0], b) <= tolerance) add(contacts, a.points[0])
  if (!b.segments.length && pointGap(b.points[0], a) <= tolerance) add(contacts, b.points[0])
  if (!a.closed && !b.closed) {
    // At a shared vertex the two strokes cross only when their local rays
    // alternate around the intersection. A V resting on a line only touches.
    const epsilon = tolerance * 0.001
    function rays(point: Point, trace: Trace) {
      return trace.segments.flatMap(({ a, b }) =>
        segmentDistance(point, a, b) <= epsilon
          ? [a, b].filter(end => distance(point, end) > epsilon).map(end => Math.atan2(end.y - point.y, end.x - point.x))
          : [])
    }
    const crossings = intersections.filter(point => {
      const first = rays(point, a), second = rays(point, b)
      if (first.length !== 2 || second.length !== 2) return false
      const ordered = [...first.map(angle => ({ angle, stroke: 0 })), ...second.map(angle => ({ angle, stroke: 1 }))]
        .sort((left, right) => left.angle - right.angle)
      return ordered.every((ray, i) => {
        const previous = ordered.at(i - 1)!
        const gap = Math.abs(ray.angle - previous.angle)
        return ray.stroke !== previous.stroke && Math.min(gap, 2 * Math.PI - gap) > 0.0001
      })
    })
    for (const point of intersections) {
      if (!crossings.includes(point)) add(contacts, point)
    }
    return { intersections: crossings, contacts }
  }
  return { intersections, contacts }
}
