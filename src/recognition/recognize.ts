import type { Sheet, Stroke } from '../parchment/sheet.ts'
import { classify, dimensions, isClosed, type Match } from './classify.ts'
import { bounds, distance, mean, mix, resample, type Point } from './geometry.ts'
import { recognitionSettings as s } from './settings.ts'

export interface Shape extends Match {
  id: string
  strokeIds: number[]
  center: Point
  bounds: ReturnType<typeof bounds>
  size: { width: number; height: number }
  angle: number
  order: number
  completedAt: number
  outline?: Point[]
}

interface Endpoint {
  point: Point
  stroke: number
  span: number
}

function joinClosedStrokes(strokes: Stroke[], paperScale: number, open: number[]) {
  const endpoints: Endpoint[] = []
  const cell = paperScale * s.joinPaperLimit
  const grid = new Map<string, number[]>()
  for (const index of open) {
    const { points } = strokes[index]
    const { span } = dimensions(points)
    for (const point of [points[0], points.at(-1)!]) {
      const key = `${Math.floor(point.x / cell)}:${Math.floor(point.y / cell)}`
      const bucket = grid.get(key) ?? []
      bucket.push(endpoints.length)
      grid.set(key, bucket)
      endpoints.push({ point, stroke: index, span })
    }
  }
  const nearest = endpoints.map(({ point, stroke, span }) => {
    let closest = Infinity, second = Infinity, neighbor = -1
    const x = Math.floor(point.x / cell), y = Math.floor(point.y / cell)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of grid.get(`${x + dx}:${y + dy}`) ?? []) {
          const other = endpoints[i]
          if (other.stroke === stroke) continue
          const gap = distance(point, other.point)
          if (gap > Math.min(span, other.span) * s.joinGap || gap > cell) continue
          if (gap < closest) {
            second = closest
            closest = gap
            neighbor = i
          } else {
            second = Math.min(second, gap)
          }
        }
      }
    }
    return second > closest * s.ambiguousJoin ? neighbor : -1
  })

  const visited = new Set<number>()
  const loops: { indices: number[]; path: Point[] }[] = []
  for (let start = 0; start < endpoints.length; start += 2) {
    if (visited.has(endpoints[start].stroke)) continue
    const indices: number[] = [], parts: Point[][] = []
    let cursor = start
    while (!visited.has(endpoints[cursor].stroke)) {
      const index = endpoints[cursor].stroke
      visited.add(index)
      indices.push(index)
      const points = strokes[index].points.map(({ x, y }) => ({ x, y }))
      parts.push(cursor % 2 === 0 ? points : points.reverse())
      const exit = cursor ^ 1
      const next = nearest[exit]
      if (next < 0 || nearest[next] !== exit) break
      if (next === start) {
        for (let i = 0; i < parts.length; i++) {
          const a = parts[i], b = parts[(i + 1) % parts.length]
          a[a.length - 1] = b[0] = mix(a.at(-1)!, b[0], 0.5)
        }
        loops.push({ indices, path: parts.flatMap(part => part.slice(0, -1)) })
        break
      }
      cursor = next
    }
  }
  return loops
}

export function recognizeSheet(sheet: Sheet): Shape[] {
  const strokes = sheet.strokes.filter(stroke => stroke.points.length > 0)
  const scale = Math.min(sheet.width, sheet.height)
  const candidates = strokes.map(({ points }) => {
    const { span, length } = dimensions(points)
    return { span, closed: span > 0 && isClosed(points, span, length) }
  })
  const open = candidates.flatMap(({ span, closed }, i) => !closed && span > scale * s.dotSpan ? [i] : [])
  const shapes: Shape[] = []
  const grouped = new Set<number>()

  function add(indices: number[], result: Match, closedPath?: readonly Point[]) {
    const group = [...indices].sort((a, b) => a - b).map(i => strokes[i])
    const points = group.flatMap(stroke => stroke.points)
    const box = bounds(points)
    const center = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
    const dx = points.map(p => p.x - center.x), dy = points.map(p => p.y - center.y)
    const axis = Math.atan2(2 * mean(dx.map((x, i) => x * dy[i])), mean(dx.map((x, i) => x * x - dy[i] ** 2))) / 2
    const strokeIds = group.map(stroke => stroke.id)
    shapes.push({
      ...result,
      id: `shape-${strokeIds[0]}`,
      strokeIds,
      center,
      bounds: box,
      size: { width: box.maxX - box.minX, height: box.maxY - box.minY },
      angle: result.angle ?? axis,
      order: Math.max(...indices),
      completedAt: group.at(-1)!.points.at(-1)!.time,
      outline: closedPath && result.kind !== 'unknown' ? resample(closedPath, s.samples, true) : undefined,
    })
  }

  for (const { indices, path } of joinClosedStrokes(strokes, scale, open)) {
    const result = classify(path, scale, true)
    if (result.kind === 'unknown' || result.kind === 'dot') continue
    add(indices, result, path)
    for (const index of indices) grouped.add(index)
  }
  strokes.forEach((stroke, index) => {
    if (grouped.has(index)) return
    const { closed } = candidates[index]
    const result = classify(stroke.points, scale, closed)
    add([index], result, closed || ['triangle-up', 'diamond', 'droplet'].includes(result.kind) ? stroke.points : undefined)
  })
  return shapes.sort((a, b) => a.order - b.order).map((shape, order) => ({ ...shape, order }))
}
