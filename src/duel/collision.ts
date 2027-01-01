import type { Fighter } from './state.ts'

export interface Point3 { x: number; y: number; z: number }
export interface HitSphere extends Point3 { radius: number }
export interface HitTarget { id: Fighter; spheres: readonly HitSphere[] }

const square = (x: number, y: number, z: number) => x * x + y * y + z * z

function intersection(a: Point3, b: Point3, sphere: HitSphere, radius: number) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
  const x = a.x - sphere.x, y = a.y - sphere.y, z = a.z - sphere.z
  const c = square(x, y, z) - (sphere.radius + radius) ** 2
  if (c <= 0) return 0
  const length = square(dx, dy, dz)
  const dot = x * dx + y * dy + z * dz
  if (length === 0 || dot >= 0) return Infinity
  const discriminant = dot ** 2 - length * c
  if (discriminant < 0) return Infinity
  const t = (-dot - Math.sqrt(discriminant)) / length
  return t <= 1 ? t : Infinity
}

export function movingIntersection(a: Point3, b: Point3, sphere: HitSphere, radius: number, previous = sphere) {
  return intersection({
    x: a.x + sphere.x - previous.x,
    y: a.y + sphere.y - previous.y,
    z: a.z + sphere.z - previous.z,
  }, b, sphere, radius)
}

export interface ContactFrame {
  previous?: readonly HitSphere[]
  immune?: (fraction: number) => boolean
  at?: (fraction: number) => readonly HitTarget[]
}

export function createContact(penetrating: boolean, blastRadius: number) {
  const hit = new Set<Fighter>()
  let stopped = false
  let lastImpact = false

  function firstContact(a: Point3, b: Point3, radius: number, target: HitTarget, previous?: readonly HitSphere[]) {
    if (stopped || hit.has(target.id)) return Infinity
    return target.spheres.reduce((nearest, sphere, index) =>
      Math.min(nearest, movingIntersection(a, b, sphere, radius, previous?.[index])), Infinity)
  }

  function splash(point: Point3, targets: readonly HitTarget[]) {
    if (blastRadius <= 0) return []
    const caught: Fighter[] = []
    for (const target of targets) {
      if (!hit.has(target.id) && target.spheres.some(sphere =>
        square(point.x - sphere.x, point.y - sphere.y, point.z - sphere.z) <= (blastRadius + sphere.radius) ** 2)) {
        hit.add(target.id)
        caught.push(target.id)
      }
    }
    return caught
  }

  return {
    firstContact,
    canHit(id: Fighter) { return !stopped && !hit.has(id) },
    sweep(a: Point3, b: Point3, radius: number, targets: readonly HitTarget[], frame?: ContactFrame) {
      if (stopped) return []
      const contacts = targets.flatMap(target => {
        const t = firstContact(a, b, radius, target, frame?.previous)
        return Number.isFinite(t) ? [{ id: target.id, t }] : []
      }).sort((a, b) => a.t - b.t)
      const impacts: { point: Point3; targets: Fighter[]; stop: boolean; avoided?: true }[] = []
      for (const { id, t } of contacts) {
        if (hit.has(id)) continue
        const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }
        hit.add(id)
        if (frame?.immune?.(t)) {
          impacts.push({ point, targets: [], stop: false, avoided: true })
          continue
        }
        lastImpact = true
        impacts.push({ point, targets: [id, ...splash(point, frame?.at?.(t) ?? targets)], stop: !penetrating })
        if (!penetrating) {
          stopped = true
          break
        }
      }
      return impacts
    },
    // A missed explosive spell can still reach a target near its destination.
    finish(point: Point3, targets: readonly HitTarget[], immune = false) {
      if (stopped || lastImpact || blastRadius <= 0) return null
      stopped = true
      const caught = splash(point, targets)
      return { point, targets: immune ? [] : caught, avoided: immune && caught.length > 0 }
    },
  }
}

export function createAim(initial: Point3, homing: boolean) {
  const snapshot = { x: initial.x, y: initial.y, z: initial.z }
  return {
    snapshot,
    steer(point: Point3, progress: number, current: Point3) {
      if (!homing) return
      const t = Math.min(1, Math.max(0, progress)) ** 2
      point.x += (current.x - snapshot.x) * t
      point.y += (current.y - snapshot.y) * t
      point.z += (current.z - snapshot.z) * t
    },
  }
}

// Predict contact on the same swept curve against the position held at roll start.
export function forecastImpact(
  sample: (age: number) => Point3, age: number, lifetime: number, horizon: number,
  radius: number, blastRadius: number, target: HitTarget,
) {
  const contact = createContact(false, blastRadius)
  const end = Math.min(lifetime, age + horizon)
  const steps = Math.max(1, Math.ceil((end - age) / .0125))
  let a = sample(age)
  for (let i = 1; i <= steps; i++) {
    const b = sample(age + (end - age) * i / steps)
    if (contact.sweep(a, b, radius, [target]).length) return '弾道'
    a = b
  }
  return end === lifetime && contact.finish(a, [target])?.targets.length ? '爆発範囲' : undefined
}
