import { CatmullRomCurve3, MathUtils, Vector3 } from 'three'
import type { Trajectory } from '../magic/trajectory.ts'
import { rangeSettings as s } from './settings.ts'

export function spellOrigin(center: Vector3, position: { x: number; y: number }, inkWidth: number, aspect: number) {
  return new Vector3(center.x + position.x * inkWidth, center.y - position.y * inkWidth / aspect, center.z)
}

export function shotOrigin(center: Vector3, position: { x: number; y: number }, inkWidth: number, radius: number) {
  const offset = MathUtils.clamp(inkWidth * 0.78, 0.54, 1.28)
  return new Vector3(center.x + position.x * offset,
    Math.max(s.floorClearance + radius, center.y - position.y * offset), center.z)
}

export function makeFlight(start: Vector3, target: Vector3, path: Trajectory | null, homing: Trajectory | null, radius: number) {
  const strength = path ? MathUtils.clamp(path.normalizedLength, 0.2, 2.6) / 2.6 : 0
  const dx = path?.direction.x ?? 0
  const dy = -(path?.direction.y ?? 0)
  const points = [start.clone()]
  for (const t of [0.24, 0.52, 0.78]) {
    const pos = start.clone().lerp(target, t)
    const bend = Math.sin(Math.PI * t) * (homing ? 1 - t * t : 1)
    pos.x += dx * s.sideLimit * strength * bend
    const desiredY = dy < 0 ? s.floorClearance + radius : s.approachHeight
    pos.y = MathUtils.lerp(pos.y, desiredY, Math.abs(dy) * strength * bend)
    if (homing) {
      const sampled = homing.curve[Math.floor((homing.curve.length - 1) * t)]
      // Preserve bends relative to the main direction, then steer back to the target.
      const normal = sampled.x * homing.direction.y - sampled.y * homing.direction.x
      pos.x += normal * (dy * 2.2) * bend
      pos.y += normal * (dx * 1.7) * bend
    }
    pos.x = MathUtils.clamp(pos.x, -s.sideLimit, s.sideLimit)
    pos.y = MathUtils.clamp(pos.y, s.floorClearance + radius, s.approachHeight)
    points.push(pos)
  }
  points.push(target.clone())
  return new CatmullRomCurve3(points)
}

export function flightPoint(curve: CatmullRomCurve3, t: number, radius: number, output = new Vector3()) {
  curve.getPoint(MathUtils.clamp(t, 0, 1), output)
  // Cubic interpolation may overshoot near the low waypoint.
  output.y = Math.max(s.floorClearance + radius, output.y)
  return output
}
