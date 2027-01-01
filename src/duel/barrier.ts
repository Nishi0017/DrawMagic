import { combatSettings } from '../magic/combat-settings.ts'
import type { BaseElement } from '../magic/definitions.ts'
import type { BasicMagic } from '../magic/generate.ts'
import { createContact, type ContactFrame, type HitTarget, type Point3 } from './collision.ts'
import type { DuelPose } from './movement.ts'
import { opponentOf, type Fighter } from './state.ts'

const s = combatSettings.barrier
const defeats: Record<BaseElement, BaseElement> = { fire: 'wind', wind: 'earth', earth: 'water', water: 'fire' }
export type Affinity = readonly (BaseElement | 'neutral')[]

export function spellAffinity(spell: BasicMagic): Affinity {
  if (spell.fusion?.primary) return [spell.fusion.primary]
  if (spell.fusion?.sourceElements.length) return spell.fusion.sourceElements
  const base = spell.combat.baseElement
  return base in defeats ? [base as BaseElement] : ['neutral']
}

export function barrierMultiplier(defender: Affinity, attacker: Affinity) {
  let sum = 0
  for (const a of defender) for (const b of attacker) {
    sum += a === 'neutral' || b === 'neutral' ? s.affinity.normal
      : a === b ? s.affinity.same : defeats[a] === b ? s.affinity.strong : defeats[b] === a ? s.affinity.weak : s.affinity.normal
  }
  return sum / (defender.length * attacker.length)
}

export function absorbDamage(power: number, durability: number, multiplier: number, penetrating = false) {
  const defendable = penetrating ? power * (1 - s.penetration) : power
  const blocked = Math.min(defendable, durability / multiplier)
  const left = Math.max(0, durability - blocked * multiplier)
  const remaining = left <= Number.EPSILON * Math.max(1, durability) * 8 ? 0 : left
  return { blocked, remaining, damage: Math.max(0, power - blocked) }
}

export interface Barrier {
  owner: Fighter
  spell: BasicMagic
  affinity: Affinity
  width: number
  height: number
  maximum: number
  durability: number
  starts: number
  expires: number
}

export function barrierDimensions(shape?: BasicMagic['barrierShape']) {
  const width = Math.max(shape?.width ?? .37, .001), height = Math.max(shape?.height ?? .37, .001)
  const g = s.geometry
  const longest = Math.max(g.minimumSpan, Math.min(g.maximumSpan, Math.max(width, height) * g.worldScale))
  const ratio = Math.max(1 / g.maximumAspect, Math.min(g.maximumAspect, width / height))
  return { width: longest * Math.min(1, ratio), height: longest / Math.max(1, ratio) }
}

export function createBarriers() {
  const active = new Map<Fighter, Barrier>()
  return {
    get(owner: Fighter, time: number) {
      const barrier = active.get(owner)
      return barrier && time >= barrier.starts && time < barrier.expires && barrier.durability > 0 ? barrier : undefined
    },
    deploy(owner: Fighter, spell: BasicMagic, time: number) {
      if (!spell.combat.barrierDurability) return
      const maximum = spell.combat.barrierDurability
      active.set(owner, { owner, spell, affinity: spellAffinity(spell), ...barrierDimensions(spell.barrierShape),
        maximum, durability: maximum, starts: time, expires: time + spell.combat.durationSeconds })
    },
    clear() { active.clear() },
  }
}

export function barrierPose(barrier: Barrier, pose: DuelPose) {
  const body = pose[barrier.owner], sign = barrier.owner === 'player' ? -1 : 1
  const front = s.geometry.forward * sign
  return { x: body.x + front * Math.sin(pose.angle), z: body.z + front * Math.cos(pose.angle),
    y: body.y - (barrier.owner === 'player' ? 1.52 : 0) +
      Math.max(s.geometry.centerHeight, barrier.height / 2 + s.geometry.floorClearance),
    angle: pose.angle }
}

function local(point: Point3, face: ReturnType<typeof barrierPose>) {
  const x = point.x - face.x, z = point.z - face.z, cos = Math.cos(face.angle), sin = Math.sin(face.angle)
  return [x * cos - z * sin, point.y - face.y, x * sin + z * cos]
}

export function barrierIntersection(barrier: Barrier, a: Point3, b: Point3, radius: number, from: DuelPose, to: DuelPose) {
  // In the moving shield's local frame the two endpoints sweep a single segment.
  const start = local(a, barrierPose(barrier, from)), end = local(b, barrierPose(barrier, to))
  const half = [barrier.width / 2, barrier.height / 2, s.geometry.halfThickness]
  let enter = 0, exit = 1
  for (let axis = 0; axis < 3; axis++) {
    const v = end[axis] - start[axis], extent = half[axis] + radius
    if (Math.abs(v) < 1e-10) {
      if (Math.abs(start[axis]) > extent) return Infinity
      continue
    }
    const a = (-extent - start[axis]) / v, b = (extent - start[axis]) / v
    enter = Math.max(enter, Math.min(a, b))
    exit = Math.min(exit, Math.max(a, b))
    if (enter > exit) return Infinity
  }
  // The broad-phase box rounds off to a sphere around edges and corners.
  const radiusSq = radius * radius
  const separation = (t: number) => half.reduce((sum, extent, axis) =>
    sum + Math.max(0, Math.abs(start[axis] + (end[axis] - start[axis]) * t) - extent) ** 2, 0)
  if (!radius || separation(enter) <= radiusSq + 1e-12) return enter
  let low = enter, high = exit
  for (let i = 0; i < 24; i++) {
    const a = (2 * low + high) / 3, b = (low + 2 * high) / 3
    if (separation(a) < separation(b)) high = b
    else low = a
  }
  high = (low + high) / 2
  if (separation(high) > radiusSq) return Infinity
  low = enter
  for (let i = 0; i < 22; i++) {
    const mid = (low + high) / 2
    if (separation(mid) <= radiusSq) high = mid
    else low = mid
  }
  return high
}

type BarrierFrame = { pose: (fraction: number) => DuelPose; time: (fraction: number) => number }
export interface GuardResult {
  barrier: Barrier
  point: Point3
  blocked: number
  damage: number
  multiplier: number
  resisted: boolean
}

function pointAt(a: Point3, b: Point3, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }
}

export function createGuardedContact(
  barriers: ReturnType<typeof createBarriers>, caster: Fighter, spell: BasicMagic, penetrating: boolean,
  blastRadius: number, onGuard: (result: GuardResult) => void,
) {
  const target = opponentOf(caster), attack = spellAffinity(spell)
  const body = createContact(penetrating, blastRadius)
  let damage = spell.combat.perShotPower, usedBarrier = false

  function guard(barrier: Barrier, point: Point3) {
    const multiplier = barrierMultiplier(barrier.affinity, attack)
    const result = absorbDamage(damage, barrier.durability, multiplier, penetrating)
    damage = result.damage
    barrier.durability = result.remaining
    usedBarrier = true
    const resisted = multiplier < 1 && barrier.affinity.some(a => a !== 'neutral' && attack.includes(defeats[a]))
    onGuard({ barrier, point, multiplier, resisted, blocked: result.blocked, damage })
  }

  return {
    get damage() { return damage },
    canHit(id: Fighter) { return damage > 0 && body.canHit(id) },
    sweep(a: Point3, b: Point3, radius: number, targets: readonly HitTarget[], frame: ContactFrame, guardFrame: BarrierFrame) {
      if (damage === 0) return []
      const defender = targets.find(item => item.id === target)
      const latest = barriers.get(target, guardFrame.time(0)) ?? barriers.get(target, guardFrame.time(1))
      if (!usedBarrier && latest && defender && body.canHit(target)) {
        const contact = barrierIntersection(latest, a, b, radius, guardFrame.pose(0), guardFrame.pose(1))
        if (contact <= body.firstContact(a, b, radius, defender, frame.previous) &&
            Number.isFinite(contact) && barriers.get(target, guardFrame.time(contact)) === latest) {
          const point = pointAt(a, b, contact)
          guard(latest, point)
          if (damage === 0) return [{ point, targets: [], stop: true, shielded: true as const }]
        }
      }
      return body.sweep(a, b, radius, targets, frame)
    },
    finish(point: Point3, targets: readonly HitTarget[], immune: boolean, pose: DuelPose, time: number) {
      if (damage === 0) return null
      const burst = body.finish(point, targets, immune)
      const barrier = barriers.get(target, time)
      if (!usedBarrier && barrier && burst?.targets.includes(target)) {
        const spheres = targets.find(item => item.id === target)!.spheres
        const distance = (sphere: typeof spheres[number]) =>
          Math.hypot(point.x - sphere.x, point.y - sphere.y, point.z - sphere.z) - sphere.radius
        const nearest = spheres.reduce((best, sphere) => distance(sphere) < distance(best) ? sphere : best)
        const contact = barrierIntersection(barrier, point, nearest, 0, pose, pose)
        if (contact < 1) guard(barrier, pointAt(point, nearest, contact))
      }
      return damage === 0 && burst ? { ...burst, targets: [] } : burst
    },
  }
}
