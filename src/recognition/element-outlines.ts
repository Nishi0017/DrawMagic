import { bounds, closedVertices, distance, intersections, rms, segmentDistance, turn, type Point } from './geometry.ts'

export function diamondCorners(vertices: Point[]) {
  if (vertices.length !== 4) return false
  const b = bounds(vertices)
  const w = b.maxX - b.minX, h = b.maxY - b.minY
  if (!w || !h) return false
  const sectors = new Set<number>()
  for (const p of vertices) {
    const x = (p.x - b.minX) / w - .5, y = (p.y - b.minY) / h - .5
    if (Math.min(Math.abs(x), Math.abs(y)) > .31 || Math.max(Math.abs(x), Math.abs(y)) < .38) return false
    sectors.add(Math.abs(x) > Math.abs(y) ? x < 0 ? 0 : 1 : y < 0 ? 2 : 3)
  }
  return sectors.size === 4
}

export function polygonFallback(points: Point[], span: number) {
  const corners = closedVertices(points, span * .037)
  if (corners.length > 12 || intersections(corners)) return
  const fits = []
  while (corners.length >= 3) {
    if (corners.length <= 4) {
      const convexTurns = corners.map((p, i) => turn(corners.at(i - 1)!, p, corners[(i + 1) % corners.length]))
      const strong = corners.every(p => {
        const i = points.indexOf(p), count = points.length
        return Math.abs(turn(points.at(i - 6)!, p, points[(i + 6) % count])) > (corners.length === 3 ? .58 : .49)
      })
      const error = rms(points.map(p => Math.min(...corners.map((a, i) =>
        segmentDistance(p, a, corners[(i + 1) % corners.length]))))) / span
      if (strong && (convexTurns.every(t => t > .44) || convexTurns.every(t => t < -.44))) {
        if (error < .063 && (corners.length === 3 || diamondCorners(corners))) fits.push({ vertices: [...corners], error })
      }
    }
    const deviations = corners.map((p, i) => segmentDistance(p, corners.at(i - 1)!, corners[(i + 1) % corners.length]))
    corners.splice(deviations.indexOf(Math.min(...deviations)), 1)
  }
  return fits.sort((a, b) => a.error - b.error)[0]
}

const levels = [.10, .22, .47, .72, .90, .97]
const taper = [.19, .39, .75, 1, .83, .53]

export function dropFit(points: Point[]) {
  let best: { error: number; tip: Point; angle: number } | undefined
  for (const angle of [0, -.18, .18, -.36, .36, -.52, .52]) {
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const rotated = points.map(p => ({ x: p.x * cos + p.y * sin, y: p.y * cos - p.x * sin }))
    const box = bounds(rotated), height = box.maxY - box.minY
    if (height < (box.maxX - box.minX) * .69) continue
    const widths: number[] = [], centers: number[] = []
    for (const fraction of levels) {
      const row = box.minY + fraction * height
      const hits: number[] = []
      for (let i = 0; i < rotated.length; i++) {
        const a = rotated[i], b = rotated[(i + 1) % rotated.length]
        if ((a.y < row) !== (b.y < row)) hits.push(a.x + (b.x - a.x) * (row - a.y) / (b.y - a.y))
      }
      if (hits.length !== 2) break
      widths.push(Math.abs(hits[1] - hits[0]))
      centers.push((hits[1] + hits[0]) / 2)
    }
    if (widths.length !== levels.length) continue
    const w = Math.max(...widths)
    const profile = widths.map(value => value / w)
    // A drop grows from a narrow tip, then closes with a rounded base.
    if (profile[0] > .43 || profile[1] > .65 || profile[3] < .82 ||
        profile[4] < .55 || profile[5] > .78 || profile[5] > profile[4] * .94) continue
    const tipIndex = rotated.findIndex(p => p.y === box.minY)
    const tip = rotated[tipIndex]
    if (Math.abs(tip.x - centers[3]) > w * .26) continue
    const base = rotated.findIndex(p => p.y === box.maxY)
    const turnAt = (i: number) => Math.abs(turn(rotated.at(i - 5)!, rotated[i], rotated[(i + 5) % rotated.length]))
    if (turnAt(tipIndex) < .60 || turnAt(base) > 1.45) continue
    const error = rms(profile.map((value, i) => value - taper[i])) +
      distance({ x: centers[1], y: 0 }, { x: centers[3], y: 0 }) / w * .25
    if (!best || error < best.error) best = { error, tip: points[tipIndex], angle }
  }
  return best
}
