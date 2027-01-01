export const paperSwaySettings = {
  horizontal: .012, vertical: .007, tilt: .017,
  cyclesPerSecond: 1.8, response: 12, maxSpeed: 4,
} as const

export interface PaperPose { x: number; y: number; angle: number }

export function createPaperSway() {
  const s = paperSwaySettings
  let momentum = 0, phase = 0
  return {
    reset() { momentum = phase = 0 },
    step(speed: number, seconds: number, width: number): PaperPose {
      const target = Math.max(-1, Math.min(1, speed / s.maxSpeed))
      momentum += (target - momentum) * -Math.expm1(-seconds * s.response)
      if (Math.abs(momentum) < .0001) {
        momentum = phase = 0
        return { x: 0, y: 0, angle: 0 }
      }
      phase = (phase + seconds * 2 * Math.PI * s.cyclesPerSecond) % (2 * Math.PI)
      return {
        x: momentum * width * s.horizontal * (.35 + .65 * Math.sin(phase)),
        y: Math.abs(momentum) * width * s.vertical * Math.sin(phase * 2),
        angle: momentum * s.tilt * (.6 + .4 * Math.cos(phase)),
      }
    },
  }
}

export function toPaperLocal(x: number, y: number, width: number, height: number, pose: PaperPose) {
  const dx = x - pose.x - width / 2, dy = y - pose.y - height / 2
  const cos = Math.cos(pose.angle), sin = Math.sin(pose.angle)
  return { x: width / 2 + dx * cos + dy * sin, y: height / 2 - dx * sin + dy * cos }
}
