import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { flightPoint } from '../src/casting/trajectory.ts'
import { createAim, createContact, forecastImpact } from '../src/duel/collision.ts'
import { cpuRecipes, cpuSheet } from '../src/duel/cpu-recipes.ts'
import { createDuelPositions, createMotion } from '../src/duel/movement.ts'
import { shotFlight, predictiveAimSettings } from '../src/duel/predictive-aim.ts'
import { createSheetAnalyzer } from '../src/recognition/analyze.ts'

const analyze = createSheetAnalyzer()
const recipe = (i: number) => analyze({ revision: 0, sheet: cpuSheet(cpuRecipes[i], () => .5) }).magic.spells[0]
const fire = recipe(0), wind = recipe(2), earth = recipe(3), bolt = recipe(6)
const start = new Vector3(0, 1.52, -4)
const target = new Vector3(0, 1.52, 5)
const positions = () => createDuelPositions(target, start)

test('static targets, instant lasers and lab keep the current target', () => {
  const motion = { positions: positions(), caster: 'cpu', speed: { player: 0, cpu: 0 }, pinned: false } as const
  const stopped = shotFlight(fire, start, target, .19, motion)
  const lab = shotFlight(fire, start, target, .19)
  assert.deepEqual(stopped.destination, target)
  assert.deepEqual(stopped.destination, lab.destination)
  assert.equal(stopped.travel, lab.travel)
  const beam = shotFlight({ ...fire, combat: { ...fire.combat, delivery: 'laser', projectileSpeed: null } },
    start, target, .19, { ...motion, speed: { player: 4, cpu: 3 } })
  assert.equal(beam.arrival, 0)
  assert.deepEqual(beam.destination, target)
})

test('element correction, flight length, launch offset and prediction caps', () => {
  const motion = { positions: positions(), caster: 'cpu', speed: { player: 4, cpu: 0 }, pinned: false } as const
  const a = shotFlight(fire, start, target, .19, motion)
  const b = shotFlight(wind, start, target, .19, motion)
  const c = shotFlight(earth, start, target, .19, motion)
  assert.deepEqual([a.correction, b.correction, c.correction, shotFlight(bolt, start, target, .19, motion).correction],
    [.55, .85, .35, .90])
  assert.ok(b.travel < c.travel)
  assert.equal(a.travel, a.curve.getLength() / fire.combat.projectileSpeed!)
  const far = start.clone().add(new Vector3(1, 0, -2))
  assert.ok(shotFlight(fire, far, target, .19, motion).travel > a.travel)
  const slow = { ...fire, combat: { ...fire.combat, projectileSpeed: .1 } }
  const capped = shotFlight(slow, start, target, .19, motion)
  assert.ok(capped.destination.distanceTo(target) <= predictiveAimSettings.maxDistance * a.correction + 1e-9)
  assert.equal(capped.arrival, slow.combat.durationSeconds)
})

for (const fps of [30, 60, 120]) {
  test(`fixed aim hits sustained travel but can miss a reversal at ${fps} FPS`, () => {
    function hits(reverse: boolean, direction: number) {
      const field = positions()
      const shot = shotFlight(wind, start, target, .19, {
        positions: field, caster: 'cpu', speed: { player: direction * 4, cpu: 0 }, pinned: false,
      })
      const snapshot = shot.destination.clone()
      const aim = createAim(shot.destination, false)
      const contact = createContact(false, 0)
      let point = start
      let age = 0
      while (age < shot.travel) {
        const elapsed = Math.min(1 / fps, shot.travel - age)
        const before = { ...field.pose.player, radius: .54 }
        field.step(f => f * elapsed * (reverse ? -4 : 4) * direction, () => 0)
        age += elapsed
        const sample = flightPoint(shot.curve, age / shot.travel, .19)
        aim.steer(sample, age / shot.travel, field.pose.player)
        const after = { ...field.pose.player, radius: .54 }
        const impact = contact.sweep(point, sample, .19, [{ id: 'player', spheres: [after] }], { previous: [before] })
        assert.deepEqual(shot.destination, snapshot)
        if (impact.length) return true
        point = sample
      }
      return false
    }
    for (const side of [-1, 1]) {
      assert.ok(hits(false, side))
      assert.ok(!hits(true, side))
    }
  })
}

test('a fixed forecast still gives a roll a just-dodge opportunity', () => {
  const field = positions()
  const shot = shotFlight(wind, start, target, .19, {
    positions: field, caster: 'cpu', speed: { player: 4, cpu: 0 }, pinned: false,
  })
  const originalTarget = { id: 'player', spheres: [{ ...shot.destination, radius: .54 }] } as const
  const startRollAt = shot.travel - .12
  const at = (age: number) => flightPoint(shot.curve, age / shot.travel, .19)
  assert.equal(forecastImpact(at, startRollAt, shot.travel, .15, .19, 0, originalTarget), '弾道')
  const motion = createMotion()
  assert.ok(motion.start(startRollAt, 1))
  const contact = createContact(false, 0)
  const from = startRollAt + .055
  assert.equal(contact.sweep(at(from), at(shot.travel), .19, [originalTarget], {
    immune: fraction => motion.invulnerable(from + fraction * (shot.travel - from)),
  })[0]?.avoided, true)
})
