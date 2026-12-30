export const liftSettings = {
  peelTravel: 0.65,
  peelScale: 0.8,
  peelRise: 0.31,
  peelBend: 0.17,
  boundaryScale: 0.55,
  arrivalScale: 0.35,
  arrivalPosition: 0.63,
  travelMs: 350,
  holdMs: 150,
  fadeMs: 200,
  maxMagicWaitMs: 900,
} as const

interface Pose {
  x: number
  y: number
  scale: number
  tilt: number
  bend: number
  glow: number
  opacity: number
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
    tilt: -2 * progress,
    bend: liftSettings.peelBend * progress,
    glow: 0,
    opacity: 1,
  }
}

export function flightTiming(reduced: boolean) {
  return reduced
    ? { travel: 120, hold: 100, fade: 120 }
    : { travel: liftSettings.travelMs, hold: liftSettings.holdMs, fade: liftSettings.fadeMs }
}

export function flightPose(start: Pose, boundary: number, target: number, width: number, time: number, reduced: boolean): Pose {
  const { travel, hold, fade } = flightTiming(reduced)
  const t = clamp(time / travel)
  const progress = t * t * (3 - 2 * t)
  // Use the crossing of the sheet's center as the size reference.
  const crossing = (boundary - start.y) / (target - start.y)
  const scaleExponent = Math.log((start.scale - liftSettings.boundaryScale) / (start.scale - liftSettings.arrivalScale))
    / Math.log(crossing)
  const arc = reduced || t === 1 ? 0 : Math.sin(Math.PI * progress)
  const elapsedAtTarget = Math.max(0, time - travel)
  const fading = clamp((elapsedAtTarget - hold) / fade)

  return {
    x: width * 0.068 * arc,
    y: start.y + (target - start.y) * progress - (reduced ? 0 : 3 * (1 - Math.cos(elapsedAtTarget / 105))),
    scale: start.scale + (liftSettings.arrivalScale - start.scale) * progress ** scaleExponent,
    tilt: start.tilt * (1 - progress) + 6 * arc,
    bend: start.bend * (1 - progress) + (reduced ? 0 : 0.06 * arc),
    glow: Math.sin(Math.PI / 2 * clamp(elapsedAtTarget / hold)) * (1 - fading) * 0.50,
    opacity: 1 - fading * fading * (3 - 2 * fading),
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
  litInk?: HTMLCanvasElement,
) {
  const ctx = output.getContext('2d')!
  const { width, height } = output
  ctx.clearRect(0, 0, width, height)
  if (pose.bend < 0.001) {
    ctx.drawImage(front, 0, 0, width, height)
  } else {
    const step = Math.max(1, Math.round(height / 100))
    for (let row = 0; row < height; row += step) {
      const end = Math.min(height, row + step)
      const fraction = row / height
      const top = Math.round(projectRow(fraction, pose.bend) * height)
      const bottom = Math.round(projectRow(end / height, pose.bend) * height)
      if (bottom <= top) continue
      const inset = width * pose.bend * 0.18 * fraction ** 2
      ctx.drawImage(front, 0, row, width, end - row, inset, top, width - inset * 2, bottom - top)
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
  if (litInk && pose.glow > 0) {
    ctx.globalAlpha = pose.glow
    ctx.drawImage(litInk, 0, 0, width, height)
    ctx.globalAlpha = 1
  }
  output.style.transform = `translate(${pose.x}px, ${pose.y}px) rotate(${pose.tilt}deg) scale(${pose.scale})`
  output.style.opacity = String(pose.opacity)
}
