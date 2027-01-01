import { castingTiming } from '../casting/timing.ts'

export const liftSettings = {
  peelTravel: 0.65,
  peelScale: 0.8,
  peelRise: 0.31,
  peelBend: 0.17,
  boundaryScale: 0.55,
  arrivalScale: 0.35,
  arrivalPosition: 0.63,
  travelMs: castingTiming.travel,
} as const

interface Pose {
  x: number
  y: number
  scale: number
  bend: number
}

function clamp(value: number) {
  return Math.min(1, Math.max(0, value))
}

export function peelPose(distance: number, height: number): Pose {
  const progress = clamp(distance / (height * liftSettings.peelTravel))
  return {
    x: 0,
    y: -height * liftSettings.peelRise * progress,
    scale: 1 - (1 - liftSettings.peelScale) * progress,
    bend: liftSettings.peelBend * progress,
  }
}

export function flightPose(start: Pose, boundary: number, target: number, time: number, reduced: boolean): Pose {
  const t = clamp(time / liftSettings.travelMs)
  const progress = t * t * (3 - 2 * t)
  const crossing = Math.max(.01, Math.min(.99, (boundary - start.y) / (target - start.y)))
  const scaleExponent = Math.log((start.scale - liftSettings.boundaryScale) / (start.scale - liftSettings.arrivalScale))
    / Math.log(crossing)
  return {
    x: 0,
    y: start.y + (target - start.y) * progress,
    scale: start.scale + (liftSettings.arrivalScale - start.scale) * progress ** scaleExponent,
    bend: start.bend * (1 - progress) + (reduced ? 0 : .045 * Math.sin(Math.PI * t) * (1 - t)),
  }
}

// The front is mapped top to bottom. At the largest bend, the projected
// derivative is still positive, so every strip keeps its original orientation.
export function projectRow(fraction: number, bend: number) {
  return fraction - bend * fraction ** 3
}

export function paintLift(
  output: HTMLCanvasElement,
  front: HTMLCanvasElement,
  pose: Pose,
) {
  const ctx = output.getContext('2d')!
  const { width, height } = output
  ctx.clearRect(0, 0, width, height)
  if (pose.bend < 0.001) {
    ctx.drawImage(front, 0, 0, width, height)
  } else {
    const { width: sourceWidth, height: sourceHeight } = front
    const step = Math.max(1, Math.round(sourceHeight / 48))
    for (let row = 0; row < sourceHeight; row += step) {
      const end = Math.min(sourceHeight, row + step)
      const fraction = row / sourceHeight
      const top = Math.round(projectRow(fraction, pose.bend) * height)
      const bottom = Math.round(projectRow(end / sourceHeight, pose.bend) * height)
      if (bottom <= top) continue
      const inset = width * pose.bend * 0.18 * fraction ** 2
      ctx.drawImage(front, 0, row, sourceWidth, end - row, inset, top, width - inset * 2, bottom - top)
    }
    const shade = ctx.createLinearGradient(0, height * 0.35, 0, height * (1 - pose.bend))
    shade.addColorStop(0, 'transparent')
    shade.addColorStop(0.8, `rgba(255, 231, 188, ${pose.bend * 0.6})`)
    shade.addColorStop(1, `rgba(104, 63, 43, ${pose.bend * 0.9})`)
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, width, height)
    ctx.globalCompositeOperation = 'source-over'
  }
  output.style.transform = `translate(${pose.x}px, ${pose.y}px) scale(${pose.scale})`
}
