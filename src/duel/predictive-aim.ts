import { Vector3 } from 'three'
import { makeFlight } from '../casting/trajectory.ts'
import type { BasicMagic } from '../magic/generate.ts'
import type { Point3 } from './collision.ts'
import type { createDuelPositions } from './movement.ts'
import { opponentOf, type Fighter } from './state.ts'

export const predictiveAimSettings = {
  correction: {
    neutral: .40, fire: .55, water: .65, wind: .85, earth: .35,
    steam: .40, lightning: .90, lava: .30, ice: .70, plant: .60, sand: .45,
  },
  maxSeconds: 1.25,
  maxDistance: 4,
} as const

type Shot = Pick<BasicMagic, 'element' | 'evolution' | 'fusion' | 'combat' | 'behavior'>
export interface AimMotion {
  positions: ReturnType<typeof createDuelPositions>
  caster: Fighter
  // Tangential distances per projectile game second, before midpoint constraints.
  speed: Record<Fighter, number>
  pinned: boolean
}

export function shotFlight(spell: Shot, start: Vector3, current: Point3, radius: number, motion?: AimMotion) {
  const laser = spell.combat.delivery === 'laser'
  const homing = spell.behavior?.aids.includes('homing') ? spell.behavior.homingTrajectory : null
  const yaw = motion?.positions.pose.angle
  const element = spell.fusion?.primary ?? spell.evolution?.baseElement ?? spell.element
  const s = predictiveAimSettings
  const correction = s.correction[element as keyof typeof s.correction] ?? s.correction.neutral
  const destination = new Vector3(current.x, current.y, current.z)
  const build = () => makeFlight(start, destination, spell.behavior?.trajectory ?? homing, homing, radius, yaw)
  const duration = (curve: ReturnType<typeof makeFlight>) => laser ? 0 : curve.getLength() / spell.combat.projectileSpeed!
  let curve = build()
  let travel = duration(curve)
  if (motion && !laser && (motion.speed.player || motion.speed.cpu)) {
    // Recompute from the new curve length so offset launches and hand-drawn bends
    // contribute to the estimate. Freeze the final curve before registering the shot.
    for (let i = 0; i < 3; i++) {
      const horizon = Math.min(travel, spell.combat.durationSeconds, s.maxSeconds)
      const future = motion.positions.predict(motion.speed.player, motion.speed.cpu, horizon, motion.pinned)[opponentOf(motion.caster)]
      destination.set(future.x - current.x, 0, future.z - current.z)
        .clampLength(0, s.maxDistance).multiplyScalar(correction)
      destination.set(destination.x + current.x, current.y, destination.z + current.z)
      curve = build()
      travel = duration(curve)
    }
  }
  return { curve, destination, homing, travel, correction, arrival: Math.min(travel, spell.combat.durationSeconds) }
}
