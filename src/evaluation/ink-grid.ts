import type { Sheet } from '../parchment/sheet.ts'
import { distance, mix, type Point } from '../recognition/geometry.ts'
import { evaluationSettings as s } from './settings.ts'

export function measureInk(sheet: Sheet) {
  const unit = Math.max(sheet.width, sheet.height) / s.gridSize
  // An empty border lets flood fill reach the outside even at the paper edge.
  const columns = Math.ceil(sheet.width / unit) + 3
  const rows = Math.ceil(sheet.height / unit) + 3
  const cells = new Uint32Array(columns * rows)
  const occupied: number[] = []
  let totalLength = 0, repeatedLength = 0, backtrackLength = 0
  const index = (point: Point) => (Math.floor(point.y / unit) + 1) * columns + Math.floor(point.x / unit) + 1
  const fullDirection = s.directionBins * 2

  function directionMask(direction: number) {
    return (1 << direction) | (1 << ((direction + 1) % fullDirection)) |
      (1 << ((direction + fullDirection - 1) % fullDirection))
  }

  for (const { points } of sheet.strokes) {
    if (!points.length) continue
    if (points.length === 1) {
      const cell = index(points[0])
      if (!cells[cell]) occupied.push(cell)
      cells[cell] |= 1 << fullDirection
      continue
    }
    let cell = -1, runLength = 0, dir = 0
    function flush() {
      if (cell < 0) return
      const existing = cells[cell]
      if (!existing) occupied.push(cell)
      const backwards = directionMask((dir + s.directionBins) % fullDirection)
      if (existing & (directionMask(dir) | backwards)) repeatedLength += runLength
      if (existing & backwards) backtrackLength += runLength
      cells[cell] |= 1 << dir
    }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      const length = distance(a, b)
      if (length === 0) continue
      totalLength += length
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      const nextDir = (Math.round(angle / Math.PI * s.directionBins) + fullDirection) % fullDirection
      const steps = Math.ceil(length / (unit * 0.45))
      for (let k = 0; k < steps; k++) {
        const nextCell = index(mix(a, b, (k + 0.5) / steps))
        if (nextCell !== cell || !(directionMask(dir) & (1 << nextDir))) {
          flush()
          cell = nextCell
          dir = nextDir
          runLength = 0
        }
        runLength += length / steps
      }
    }
    flush()
    // Include the endpoints so shared pen-lift vertices close consistently.
    for (const point of [points[0], points.at(-1)!]) {
      const cell = index(point)
      if (!cells[cell]) {
        occupied.push(cell)
        cells[cell] |= 1 << fullDirection
      }
    }
  }

  const visited = new Uint8Array(cells.length)
  const queue = new Int32Array(cells.length)
  function fill(start: number) {
    let head = 0, tail = 1
    queue[0] = start
    visited[start] = 1
    function enqueue(next: number) {
      if (!visited[next] && !cells[next]) {
        visited[next] = 1
        queue[tail++] = next
      }
    }
    while (head < tail) {
      const cell = queue[head++]
      if (cell % columns > 0) enqueue(cell - 1)
      if (cell % columns < columns - 1) enqueue(cell + 1)
      if (cell >= columns) enqueue(cell - columns)
      if (cell + columns < cells.length) enqueue(cell + columns)
    }
    return tail
  }
  fill(0)
  let closedRegions = 0, innerCells = 0
  for (let i = 0; i < cells.length; i++) {
    if (visited[i] || cells[i]) continue
    const count = fill(i)
    if (count >= s.minimumRegionCells) {
      closedRegions++
      innerCells += count
    }
  }
  return { unit, columns, rows, occupied, cells, totalLength, repeatedLength, backtrackLength, closedRegions, innerCells }
}

export function gridSymmetry(ink: ReturnType<typeof measureInk>) {
  if (!ink.occupied.length) return { center: null, rotation: [], reflection: null }
  const { columns, rows, occupied, cells, unit } = ink
  const center = occupied.reduce((sum, cell) => ({
    x: sum.x + cell % columns / occupied.length,
    y: sum.y + Math.floor(cell / columns) / occupied.length,
  }), { x: 0, y: 0 })
  function score(angle: number, mirror: boolean) {
    const cos = Math.cos(angle), sin = Math.sin(angle)
    let visible = 0
    for (const cell of occupied) {
      const dx = cell % columns - center.x, dy = Math.floor(cell / columns) - center.y
      const x = center.x + cos * dx + (mirror ? sin : -sin) * dy
      const y = center.y + sin * dx + (mirror ? -cos : cos) * dy
      let best = Infinity
      const roundedX = Math.round(x), roundedY = Math.round(y)
      const radius = s.symmetryCellRadius
      for (let i = -radius; i <= radius; i++) {
        for (let j = -radius; j <= radius; j++) {
          const u = roundedX + i, v = roundedY + j
          if (u >= 0 && u < columns && v >= 0 && v < rows && cells[v * columns + u]) {
            best = Math.min(best, (x - u) ** 2 + (y - v) ** 2)
          }
        }
      }
      visible += Math.max(0, 1 - Math.sqrt(best) / (radius + 0.75))
    }
    return visible / occupied.length
  }
  let reflection = { angle: 0, score: 0 }
  for (let i = 0; i < s.mirrorAxes; i++) {
    const angle = Math.PI * i / s.mirrorAxes
    const fit = score(angle * 2, true)
    if (fit > reflection.score) reflection = { angle, score: fit }
  }
  return {
    center: { x: (center.x - 0.5) * unit, y: (center.y - 0.5) * unit },
    rotation: s.rotationOrders.map(order => ({
      order,
      score: Array.from({ length: order - 1 }, (_, i) => score(2 * Math.PI * (i + 1) / order, false))
        .reduce((sum, value) => sum + value, 0) / (order - 1),
    })),
    reflection,
  }
}
