export interface Point { x: number; y: number }

export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
export const clamp = (value: number) => Math.max(0, Math.min(1, value))
export const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
export const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
export const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
export const rms = (values: number[]) => Math.sqrt(mean(values.map(value => value * value)))

export function bounds(points: readonly Point[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const { x, y } of points) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return { minX, minY, maxX, maxY }
}

export function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y
  const length = dx * dx + dy * dy
  return length === 0 ? distance(p, a) : distance(p, mix(a, b, clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length)))
}

export function resample(points: readonly Point[], count: number, closed: boolean) {
  const path = closed ? [...points, points[0]] : points
  const lengths = [0]
  for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + distance(path[i - 1], path[i]))
  const total = lengths.at(-1)!
  if (!total) return [points[0]]
  let i = 1
  return Array.from({ length: count }, (_, index) => {
    const target = total * index / (closed ? count : count - 1)
    while (i < path.length - 1 && (lengths[i] < target || lengths[i] === lengths[i - 1])) i++
    const span = lengths[i] - lengths[i - 1]
    return span ? mix(path[i - 1], path[i], (target - lengths[i - 1]) / span) : path[i]
  })
}

export function simplify(points: Point[], tolerance: number): Point[] {
  let farthest = 0, greatest = tolerance
  for (let i = 1; i < points.length - 1; i++) {
    const error = segmentDistance(points[i], points[0], points.at(-1)!)
    if (error > greatest) {
      greatest = error
      farthest = i
    }
  }
  if (!farthest) return [points[0], points.at(-1)!]
  return [...simplify(points.slice(0, farthest + 1), tolerance).slice(0, -1), ...simplify(points.slice(farthest), tolerance)]
}

export function closedVertices(points: Point[], tolerance: number) {
  // Splitting at the diameter avoids treating the drawing seam as a corner.
  let a = 0, b = 1, diameter = 0
  for (let i = 0; i < points.length - 1; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const length = distance(points[i], points[j])
      if (length > diameter) {
        a = i
        b = j
        diameter = length
      }
    }
  }
  return [
    ...simplify(points.slice(a, b + 1), tolerance).slice(0, -1),
    ...simplify([...points.slice(b), ...points.slice(0, a + 1)], tolerance).slice(0, -1),
  ]
}

export function turn(a: Point, b: Point, c: Point) {
  return Math.atan2(cross(a, b, c), (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y))
}

export function intersections(vertices: Point[]) {
  let count = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i], b = vertices[(i + 1) % vertices.length]
    for (let j = i + 2; j < vertices.length; j++) {
      if (i === 0 && j === vertices.length - 1) continue
      const c = vertices[j], d = vertices[(j + 1) % vertices.length]
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) count++
    }
  }
  return count
}
