import type { Point3 } from './collision.ts'

export type Direction = -1 | 1
export const movementSettings = {
  speed: 4,
  drawingSpeedFactor: .5,
  midpointLimit: 2.75,
  keyTapMs: 250,
  stickDeadZone: 10,
  stickFull: 62,
  flick: { minDistance: 36, maxMs: 210, minSpeed: 330, minHorizontalRatio: 1.65 },
  roll: { distance: 3.5, startup: .05, invulnerable: .25, finish: .10, recovery: .30 },
  just: { forecast: .15, seconds: 1.5, cpuRate: .20, feedback: .58 },
  staggerResistance: .8,
} as const
const s = movementSettings
const immunityEnd = s.roll.startup + s.roll.invulnerable
const actionEnd = immunityEnd + s.roll.finish
const rollEnd = actionEnd + s.roll.recovery

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const ease = (n: number) => n * n * (3 - 2 * n)
const TAU = 2 * Math.PI

export function orbitPoint(center: Point3, radius: number, angle: number, y: number): Point3 {
  return { x: center.x + Math.sin(angle) * radius, y, z: center.z + Math.cos(angle) * radius }
}

export function stickAxis(dx: number) {
  return Math.sign(dx) * clamp((Math.abs(dx) - s.stickDeadZone) / (s.stickFull - s.stickDeadZone), 0, 1)
}

export function flickDirection(dx: number, dy: number, ms: number): Direction | 0 {
  const distance = Math.abs(dx)
  const f = s.flick
  if (ms <= 0 || ms > f.maxMs || distance < f.minDistance ||
      distance * 1000 / ms < f.minSpeed || distance < Math.abs(dy) * f.minHorizontalRatio) return 0
  return dx < 0 ? -1 : 1
}

export function createMovementKeys() {
  const held = new Map<Direction, number>()
  let last: { direction: Direction; now: number } | undefined
  return {
    get axis() { return [...held.keys()].at(-1) ?? 0 },
    down(direction: Direction, now: number, repeat: boolean) {
      if (repeat || held.has(direction)) return 0
      held.set(direction, now)
      const double = last?.direction === direction && now - last.now <= s.keyTapMs
      last = double ? undefined : { direction, now }
      return double ? direction : 0
    },
    up(direction: Direction) { held.delete(direction) },
    reset() { last = undefined; held.clear() },
  }
}

export function createStagger(damageThreshold: number, seconds: number) {
  let until = 0, resistantUntil = 0
  return {
    get until() { return until },
    remaining(now: number) { return Math.max(0, until - now) },
    resistance(now: number) { return Math.max(0, resistantUntil - Math.max(until, now)) },
    apply(damage: number, now: number) {
      if (damage < damageThreshold || now < resistantUntil) return false
      until = now + seconds
      resistantUntil = until + s.staggerResistance
      return true
    },
    reset() { until = resistantUntil = 0 },
  }
}

export function createMotion(speed: number = s.speed) {
  let roll: { since: number; direction: Direction; interrupted: number } | undefined
  const rollProgress = (age: number) => ease(clamp((age - s.roll.startup / 2) / (actionEnd - s.roll.startup / 2), 0, 1))
  function invulnerable(now: number) {
    return Boolean(roll && now >= roll.since + s.roll.startup && now < roll.since + immunityEnd && now < roll.interrupted)
  }

  return {
    invulnerable,
    get lockedUntil() { return roll ? roll.since + rollEnd : 0 },
    view(now: number) {
      const age = roll ? now - roll.since : Infinity
      const phase = age < s.roll.startup ? 'startup' : age < immunityEnd ? 'dodge'
        : age < actionEnd ? 'finish' : age < rollEnd ? 'recovery' : 'ready'
      const dodging = invulnerable(now)
      return {
        phase, blocked: age < rollEnd, immunity: dodging ? immunityEnd - age : 0,
        recovery: age < rollEnd ? clamp(rollEnd - age, 0, s.roll.recovery) : 0,
        tilt: roll && age < actionEnd && now < roll.interrupted ? roll.direction * Math.sin(Math.PI * clamp(age / actionEnd, 0, 1)) : 0,
      } as const
    },
    start(now: number, direction: Direction) {
      if (roll && now - roll.since < rollEnd) return false
      roll = { since: now, direction, interrupted: Infinity }
      return true
    },
    interrupt(now: number) { if (roll) roll.interrupted = now },
    travel(from: number, to: number, axis: number, drawing: boolean, staggerUntil: number) {
      const activeRoll = roll
      const span = to - from
      const moveFrom = Math.max(from, staggerUntil, activeRoll ? activeRoll.since + rollEnd : 0)
      const base = speed * (drawing ? s.drawingSpeedFactor : 1) * axis
      return (fraction: number) => {
        const time = from + span * fraction
        const rolled = activeRoll ? activeRoll.direction * s.roll.distance *
          (rollProgress(Math.min(time, activeRoll.interrupted) - activeRoll.since) -
           rollProgress(Math.min(from, activeRoll.interrupted) - activeRoll.since)) : 0
        return rolled + base * Math.max(0, time - moveFrom)
      }
    },
    reset() { roll = undefined },
  }
}

type Travel = (fraction: number) => number
export interface DuelPose { angle: number; player: Point3; cpu: Point3 }

export function createDuelPositions(initialPlayer: Point3, initialCpu: Point3, limit: number = s.midpointLimit) {
  const distance = Math.hypot(initialPlayer.x - initialCpu.x, initialPlayer.z - initialCpu.z)
  const origin = { x: (initialPlayer.x + initialCpu.x) / 2, z: (initialPlayer.z + initialCpu.z) / 2 }
  const initial = { ...origin, angle: Math.atan2(initialPlayer.x - initialCpu.x, initialPlayer.z - initialCpu.z) }
  let center = initial

  function pose({ x, z, angle }: typeof center): DuelPose {
    const midpoint = { x, y: 0, z }
    return { angle, player: orbitPoint(midpoint, distance / 2, angle, initialPlayer.y),
      cpu: orbitPoint(midpoint, -distance / 2, angle, initialCpu.y) }
  }

  function integrate(from: typeof center, player: number, cpu: number) {
    // Local right is opposite for the two facing fighters. Integrate the moving tangent
    // over the angle change, so a stationary opponent stays fixed in the open court.
    const turn = (player + cpu) / distance
    const half = turn / 2
    const shift = (player - cpu) / 2 * (half === 0 ? 1 : Math.sin(half) / half)
    return { angle: from.angle + turn,
      x: from.x + Math.cos(from.angle + half) * shift,
      z: from.z - Math.sin(from.angle + half) * shift }
  }

  function bounded(from: typeof center, player: number, cpu: number, pinned: boolean) {
    const next = integrate(from, player, cpu)
    const dx = next.x - origin.x, dz = next.z - origin.z
    const length = Math.hypot(dx, dz)
    if (length <= limit) return next
    if (pinned) {
      // A staggered fighter must not be dragged by the boundary correction.
      let low = 0, high = 1
      for (let i = 0; i < 12; i++) {
        const f = (low + high) / 2
        const trial = integrate(from, player * f, cpu * f)
        if (Math.hypot(trial.x - origin.x, trial.z - origin.z) <= limit) low = f
        else high = f
      }
      return integrate(from, player * low, cpu * low)
    }
    return { angle: next.angle, x: origin.x + dx * limit / length, z: origin.z + dz * limit / length }
  }

  return {
    distance,
    get pose() { return pose(center) },
    reset() { center = initial },
    predict(playerSpeed: number, cpuSpeed: number, seconds: number, pinned: boolean) {
      const count = Math.max(1, Math.ceil(seconds * 60))
      let next = center
      for (let i = 0; i < count; i++) {
        next = bounded(next, playerSpeed * seconds / count, cpuSpeed * seconds / count, pinned)
      }
      return pose(next)
    },
    step(player: Travel, cpu: Travel, pinned = false) {
      const count = Math.max(1, Math.ceil((Math.abs(player(1)) + Math.abs(cpu(1))) / .05))
      const centers = [center]
      for (let i = 1; i <= count; i++) {
        centers.push(bounded(centers[i - 1], player(i / count) - player((i - 1) / count),
          cpu(i / count) - cpu((i - 1) / count), pinned))
      }
      center = centers[count]
      center = { ...center, angle: (center.angle % TAU + TAU) % TAU }
      return (fraction: number) => {
        const i = Math.floor(fraction * count)
        if (i >= count) return pose(centers[count])
        return pose(bounded(centers[i], player(fraction) - player(i / count), cpu(fraction) - cpu(i / count), pinned))
      }
    },
  }
}

export function tangentialDistance(before: Point3, after: Point3, angle: number) {
  return (after.x - before.x) * Math.cos(angle) - (after.z - before.z) * Math.sin(angle)
}
