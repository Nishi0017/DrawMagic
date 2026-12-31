import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { flightPoint, makeFlight } from '../src/casting/trajectory.ts'
import { createDuelClock } from '../src/duel/clock.ts'
import { createAim, createContact, forecastImpact, movingIntersection, type HitTarget } from '../src/duel/collision.ts'
import { createCpu } from '../src/duel/cpu.ts'
import { createMovementKeys, createOrbit, createStagger, flickDirection, orbitPoint, stickAxis } from '../src/duel/movement.ts'

function near(actual: number, target: number, epsilon = 1e-8) {
  assert.ok(Math.abs(actual - target) < epsilon, `expected ${target}, received ${actual}`)
}

test('both directions make continuous full orbits at 30, 60 and 120 fps and retain radius and facing', t => {
  const center = new Vector3(0, 0, -5)
  for (const fps of [30, 60, 120]) {
    for (const direction of [-1, 1]) {
      const radius = 10.34
      const orbit = createOrbit(radius, 0)
      let distance = 0
      for (let i = 1; i <= fps * 20; i++) {
        const sampler = orbit.step((i - 1) / fps, i / fps, 1 / fps, direction, false, 0)
        const p = orbitPoint(center, radius, sampler(1), 0)
        near(center.distanceTo(new Vector3(p.x, p.y, p.z)), radius)
        const inward = new Vector3(-Math.sin(orbit.angle), 0, -Math.cos(orbit.angle))
        near(inward.dot(center.clone().sub(new Vector3(p.x, p.y, p.z)).normalize()), 1)
        distance += (sampler(1) - sampler(0)) * radius
      }
      near(distance, direction * 80)
      t.diagnostic(`${fps} fps, direction ${direction}: ${distance.toFixed(3)} units in 20 s`)
    }
  }
})

test('drawing uses half-speed in real time without applying the global slow rate twice', () => {
  const orbit = createOrbit(10, 0)
  orbit.step(0, .125, 1, 1, true, 0)
  near(orbit.angle, .2)
  near(orbit.speed, 2)
  orbit.step(.125, .25, 1, 1, false, 0)
  near(orbit.angle, .25)
})

test('roll phases have exact immunity and recovery, cover 3.5 units at each frame rate, and block repeats', () => {
  for (const fps of [30, 60, 120]) {
    const orbit = createOrbit(10, 0)
    assert.ok(orbit.start(0, 1))
    assert.equal(orbit.view(0).phase, 'startup')
    assert.equal(orbit.invulnerable(.0499), false)
    assert.equal(orbit.invulnerable(.05), true)
    assert.equal(orbit.invulnerable(.2999), true)
    assert.equal(orbit.invulnerable(.3), false)
    assert.equal(orbit.view(.37).phase, 'finish')
    assert.equal(orbit.view(.40).phase, 'recovery')
    assert.equal(orbit.start(.6999, -1), false)
    for (let i = 1; i <= fps; i++) orbit.step((i - 1) / fps, i / fps, 1 / fps, 0, false, 0)
    near(orbit.angle * 10, 3.5)
    assert.equal(orbit.view(.70).blocked, false)
    assert.ok(orbit.start(.70, -1))
    orbit.step(.7, 1.4, .7, 0, false, 0)
    near(orbit.angle, 0)
  }
})

test('stick dead zone, direction, speed, release window and key repeats are independent', () => {
  assert.equal(stickAxis(5), 0)
  assert.equal(stickAxis(-65), -1)
  assert.equal(stickAxis(62), 1)
  assert.equal(flickDirection(-51, 11, 120), -1)
  assert.equal(flickDirection(51, 0, 150), 1)
  assert.equal(flickDirection(90, 5, 251), 0)
  assert.equal(flickDirection(58, 45, 100), 0)
  assert.equal(flickDirection(42, 1, 160), 0)
  assert.equal(flickDirection(34, 0, 50), 0)
  const keys = createMovementKeys()
  assert.equal(keys.down(-1, 0, false), 0)
  assert.equal(keys.down(-1, 75, true), 0)
  keys.up(-1)
  assert.equal(keys.down(-1, 250, false), -1)
  assert.equal(keys.axis, -1)
  assert.equal(keys.down(1, 300, false), 0)
  assert.equal(keys.axis, 1)
  keys.up(1)
  assert.equal(keys.axis, -1)
  keys.reset()
  assert.equal(keys.axis, 0)
  assert.equal(keys.down(1, 350, false), 0)
  keys.up(1)
  assert.equal(keys.down(1, 601, false), 0)
})

test('relative sweeps catch high-speed crossings and an invulnerable contact is consumed per attack', () => {
  const a = { x: 0, y: 0, z: -4 }, b = { x: 0, y: 0, z: 4 }
  const old = { x: -4, y: 0, z: 0, radius: .5 }, current = { ...old, x: 4 }
  const targets: HitTarget[] = [{ id: 'player', spheres: [current] }]
  assert.equal(movingIntersection(a, b, current, .1), Infinity)
  assert.ok(movingIntersection(a, b, current, .1, old) < .5)
  for (const piercing of [false, true]) {
    const shot = createContact(piercing, 2)
    const avoided = shot.sweep(a, b, .1, targets, { previous: [old], immune: t => t < .5 })
    assert.equal(avoided.length, 1)
    assert.equal(avoided[0].avoided, true)
    assert.equal(avoided[0].stop, false)
    assert.deepEqual(shot.finish(b, targets)?.targets, [])
    assert.deepEqual(shot.sweep(old, current, .1, targets), [])
  }
})

test('forecast uses velocity and direction and includes imminent blast reach', () => {
  const player: HitTarget = { id: 'player', spheres: [{ x: 0, y: 0, z: 0, radius: .25 }] }
  const direct = (t: number) => ({ x: 0, y: 0, z: 1.5 - 10 * t })
  assert.equal(forecastImpact(direct, 0, .4, .15, .1, 0, player), '弾道')
  assert.equal(forecastImpact(t => ({ x: 0, y: 0, z: 1 + t }), 0, .4, .15, .1, 0, player), undefined)
  assert.equal(forecastImpact(direct, 0, .4, .05, .1, 0, player), undefined)
  const offset = (t: number) => ({ ...direct(t), x: .9 })
  assert.equal(forecastImpact(offset, 0, .15, .15, .1, .75, player), '爆発範囲')
})

test('orbit movement can evade a fixed shot while homing steers toward the new position', () => {
  const start = new Vector3(0, 1.5, -5)
  const prior = new Vector3(0, 1.5, 5.34)
  const current = new Vector3(3.3, 1.5, 4.8)
  const path = makeFlight(start, prior, null, null, .18)
  const player: HitTarget = { id: 'player', spheres: [{ ...current, radius: .54 }] }
  for (const homing of [false, true]) {
    const aim = createAim(prior, homing)
    const contact = createContact(false, 0)
    let last = start
    let landed = false
    for (let i = 1; i <= 30; i++) {
      const next = flightPoint(path, i / 30, .18)
      aim.steer(next, i / 30, current)
      landed ||= contact.sweep(last, next, .18, [player]).length > 0
      last = next
    }
    assert.equal(landed, homing)
  }
})

test('stagger has a per-hit threshold, cannot be extended, and CPU resumes the same cast', () => {
  const stagger = createStagger(15, .2)
  assert.equal(stagger.apply(14.99, 0), false)
  assert.equal(stagger.apply(15, 0), true)
  assert.equal(stagger.apply(25, .1), false)
  near(stagger.remaining(.1), .1)
  assert.equal(stagger.apply(100, .99), false)
  assert.equal(stagger.apply(20, 1), true)
  const cpu = createCpu(() => {}, () => {}, () => 0)
  cpu.start(1)
  cpu.step(3.5)
  assert.equal(cpu.view.phase, 'draw')
  const view = cpu.view
  const stop = createStagger(15, .2)
  stop.apply(16, 3.5)
  let last = 3.5
  for (const time of [3.55, 3.62, 3.69, 3.70]) {
    const active = time - Math.max(last, stop.until)
    if (active > 0) cpu.step(active)
    last = time
    assert.equal(cpu.view.progress, view.progress)
    assert.equal(cpu.view.sheet, view.sheet)
  }
  cpu.step(3.8 - last)
  assert.ok(cpu.view.progress > view.progress)
})

test('just dodge caps only CPU time, takes the slower rate where drawing overlaps, and expires in real time', () => {
  for (const fps of [30, 60, 120]) {
    const clock = createDuelClock()
    clock.reset(0)
    clock.capCpu(1.5, .20)
    clock.inkStart(0, 0, 0)
    for (let i = 1; i <= fps * 2; i++) {
      const ms = i * 1000 / fps
      if (i % (fps / 10) === 0) clock.inkMove(ms, i * 10, 0)
      clock.tick(ms)
      if (i === fps) near(clock.cpuRate, .15)
    }
    near(clock.seconds, .325)
    near(clock.cpuSeconds, .325)
    near(clock.cpuSlowRemaining, 0)
  }
  const clock = createDuelClock()
  clock.reset(0)
  clock.capCpu(1.5, .20)
  clock.tick(2000)
  near(clock.cpuSeconds, .8)
  near(clock.seconds, 2)
  clock.capCpu(1.5, .20)
  clock.inkStart(2000, 0, 0)
  for (const ms of [2300, 2600, 2900, 3200, 3500, 3800, 4000, 4200]) clock.inkMove(ms, ms / 10, 0)
  clock.tick(4200)
  near(clock.seconds, 2.378)
  near(clock.cpuSeconds, 1.178)
})

test('an interrupted roll stops traveling, stagger recovery does not retroactively move the player', () => {
  const orbit = createOrbit(10, 0)
  orbit.start(0, 1)
  orbit.step(0, .03, .03, 0, false, 0)
  const angle = orbit.angle
  orbit.interrupt(.03)
  assert.equal(orbit.invulnerable(.1), false)
  orbit.step(.03, .24, .21, -1, false, .23)
  near(orbit.angle, angle)
  orbit.step(.24, .80, .56, 1, false, 0)
  near(orbit.angle, angle + .04)
})

test('the drawing curve can cross the CPU cap within a single integration segment', () => {
  const clock = createDuelClock()
  clock.inkStart(0, 0, 0)
  for (const ms of [400, 800, 1200]) clock.inkMove(ms, ms / 10, 0)
  clock.tick(1200)
  const cpuStart = clock.cpuSeconds
  clock.capCpu(1.5, .20)
  for (const ms of [1600, 2000, 2400]) clock.inkMove(ms, ms / 10, 0)
  clock.tick(2400)
  near(clock.cpuRate, .20)
  // 1.20–1.50 s under cap, followed by 0.90 s capped at .20.
  near(clock.cpuSeconds - cpuStart, .3 * (.17 + .20) / 2 + .90 * .20)
})
