import type { Point3 } from './collision.ts'

export type Direction = -1 | 1
export const movementSettings = {
  speed: 4,
  drawingSpeedFactor: .5,
  drawingUsesRealTime: true,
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

export function createOrbit(radius: number, initialAngle: number) {
  let angle = initialAngle
  let roll: { since: number; direction: Direction; interrupted: number } | undefined
  let speed = 0
  const rollProgress = (age: number) => ease(clamp((age - s.roll.startup / 2) / (actionEnd - s.roll.startup / 2), 0, 1))
  function invulnerable(now: number) {
    return Boolean(roll && now >= roll.since + s.roll.startup && now < roll.since + immunityEnd && now < roll.interrupted)
  }

  return {
    get angle() { return angle },
    get speed() { return speed },
    invulnerable,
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
    step(from: number, to: number, real: number, axis: number, drawing: boolean, staggerUntil: number) {
      const start = angle, activeRoll = roll
      const span = to - from
      const moveFrom = Math.max(from, staggerUntil, activeRoll ? activeRoll.since + rollEnd : 0)
      const base = s.speed * (drawing ? s.drawingSpeedFactor : 1) * axis
      const ratio = drawing && s.drawingUsesRealTime && span > 0 ? real / span : 1
      function sample(fraction: number) {
        const time = from + span * fraction
        const rolled = activeRoll ? activeRoll.direction * s.roll.distance *
          (rollProgress(Math.min(time, activeRoll.interrupted) - activeRoll.since) -
           rollProgress(Math.min(from, activeRoll.interrupted) - activeRoll.since)) : 0
        return start + (rolled + base * ratio * Math.max(0, time - moveFrom)) / radius
      }
      const end = sample(1)
      angle = (end % TAU + TAU) % TAU
      speed = real > 0 ? (end - start) * radius / real : 0
      return sample
    },
    reset() { angle = initialAngle; roll = undefined; speed = 0 },
    stop() { roll = undefined; speed = 0 },
  }
}
