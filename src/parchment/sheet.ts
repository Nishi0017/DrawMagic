export interface Size {
  width: number
  height: number
}

export interface InkPoint {
  x: number
  y: number
  time: number
}

export interface Stroke {
  id: number
  points: InkPoint[]
}

export interface Sheet extends Size {
  strokes: Stroke[]
}

export function fitSheet(sheet: Size, viewport: Size) {
  const scale = Math.min(viewport.width / sheet.width, viewport.height / sheet.height)
  return {
    scale,
    x: (viewport.width - sheet.width * scale) / 2,
    y: (viewport.height - sheet.height * scale) / 2,
  }
}

export function isOnSheet(point: InkPoint, sheet: Size) {
  return point.x >= 0 && point.x <= sheet.width && point.y >= 0 && point.y <= sheet.height
}

// Clip an outgoing segment at the first edge it touches, including its timestamp.
export function clipToSheet(from: InkPoint, to: InkPoint, sheet: Size): InkPoint {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const xLimit = dx > 0 ? (sheet.width - from.x) / dx : dx < 0 ? -from.x / dx : Infinity
  const yLimit = dy > 0 ? (sheet.height - from.y) / dy : dy < 0 ? -from.y / dy : Infinity
  const fraction = Math.min(1, xLimit, yLimit)
  return {
    x: Math.max(0, Math.min(sheet.width, from.x + dx * fraction)),
    y: Math.max(0, Math.min(sheet.height, from.y + dy * fraction)),
    time: from.time + (to.time - from.time) * fraction,
  }
}

export function peelThreshold(height: number) {
  return Math.min(108, Math.max(36, height * 0.28))
}

export function canReleaseSheet(sheet: Sheet, distance: number, viewportHeight: number, cancelled: boolean) {
  return !cancelled && sheet.strokes.length > 0 && distance >= peelThreshold(viewportHeight)
}
