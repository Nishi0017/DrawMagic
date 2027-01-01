import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { flightPoint, makeFlight } from '../src/casting/trajectory.ts'
import { createDuelClock } from '../src/duel/clock.ts'
import { createAim, createContact } from '../src/duel/collision.ts'
import { cpuMovementSettings, createCpuMovement, isCpuChanting } from '../src/duel/cpu-movement.ts'
import { createDuelPositions, createMotion, movementSettings } from '../src/duel/movement.ts'
import { createPaperSway, toPaperLocal } from '../src/parchment/sway.ts'

const player = { x: 0, y: 1.52, z: 5.34 }, cpu = { x: 0, y: 0, z: -5 }
const near = (actual: number, wanted: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - wanted) < tolerance, `${actual} ≠ ${wanted}`)

test('each tangent acts independently in the open court; equal local directions turn, opposite directions translate', () => {
  for (const [p, c] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const pair = createDuelPositions(player, cpu)
    const sample = pair.step(f => f * p, f => f * c)
    for (const f of [0, .1, .6, 1]) {
      const a = sample(f)
      near(Math.hypot(a.player.x - a.cpu.x, a.player.z - a.cpu.z), pair.distance)
      near(a.angle, f * (p + c) / pair.distance)
      if (!c) near(Math.hypot(a.cpu.x - cpu.x, a.cpu.z - cpu.z), 0)
      if (!p) near(Math.hypot(a.player.x - player.x, a.player.z - player.z), 0)
    }
    if (p === -c) near(pair.pose.player.x, 1)
    if (p === c) near((pair.pose.player.x + pair.pose.cpu.x) / 2, 0)
  }
})

test('both fighters can complete full turns without gaps or midpoint drift under sustained movement', t => {
  const endpoints = []
  for (const fps of [30, 60, 120]) {
    const pair = createDuelPositions(player, cpu)
    let turns = 0
    for (let i = 0; i < 90 * fps; i++) {
      const p = i < 20 * fps ? 4 : i < 50 * fps ? 4 : -4
      const c = i < 20 * fps ? 3 : i < 50 * fps ? -3 : 0
      const sample = pair.step(f => f * p / fps, f => f * c / fps)
      const start = sample(0), end = sample(1)
      turns += end.angle - start.angle
      near(Math.hypot(end.player.x - end.cpu.x, end.player.z - end.cpu.z), pair.distance)
      assert.ok(Math.hypot((end.player.x + end.cpu.x) / 2, (end.player.z + end.cpu.z) / 2 - .17) <= movementSettings.midpointLimit + 1e-8)
      assert.ok(Math.hypot(end.cpu.x - start.cpu.x, end.cpu.z - start.cpu.z) < (Math.abs(p) + Math.abs(c)) / fps + 1e-8)
      assert.ok(Math.hypot(end.player.x - start.player.x, end.player.z - start.player.z) < (Math.abs(p) + Math.abs(c)) / fps + 1e-8)
      if (i === 20 * fps - 1) assert.ok(turns > 2 * Math.PI)
    }
    endpoints.push(pair.pose)
    t.diagnostic(`${fps} fps: 90 s bounded, distance ${pair.distance.toFixed(2)} unit`)
  }
  for (const p of endpoints) near(Math.hypot(p.player.x - endpoints[0].player.x, p.player.z - endpoints[0].player.z), 0, .025)
})

test('boundary correction does not displace a staggered opponent', () => {
  const pair = createDuelPositions(player, cpu)
  pair.step(f => 2.75 * f, f => -2.75 * f)
  const before = pair.pose.cpu
  pair.step(f => f * 4, () => 0, true)
  near(Math.hypot(pair.pose.cpu.x - before.x, pair.pose.cpu.z - before.z), 0)
  near((pair.pose.cpu.x + pair.pose.player.x) / 2, 2.75)
})

test('game-clock integration applies the drawing rate to player travel and the enemy cap to CPU travel', () => {
  for (const fps of [30, 60, 120]) {
    const clock = createDuelClock()
    const p = createMotion(), c = createMotion(cpuMovementSettings.NORMAL.speed)
    clock.inkStart(0, 0, 0)
    clock.capCpu(1.5, .2)
    let last = 0, cpuLast = 0, playerDistance = 0, cpuDistance = 0
    for (let i = 1; i <= fps * 6; i++) {
      const t = i * 1000 / fps
      clock.inkMove(t, i * 7, 0)
      clock.tick(t)
      playerDistance += p.travel(last, clock.seconds, 1, true, 0)(1)
      cpuDistance += c.travel(cpuLast, clock.cpuSeconds, 1, isCpuChanting('draw'), 0)(1)
      last = clock.seconds
      cpuLast = clock.cpuSeconds
    }
    near(playerDistance, 5.5)
    near(cpuDistance, 4.125)
  }
})

test('CPU profile reacts after its delay, suppresses repeat rolls, and can stop and change direction', () => {
  const ai = createCpuMovement('NORMAL', () => .1)
  ai.reset()
  assert.equal(ai.axis, 0)
  ai.observe(0)
  assert.equal(ai.step(.49, false), 0)
  assert.equal(Math.abs(ai.step(.5, false)), 1)
  ai.observe(.6)
  assert.equal(ai.step(1.1, true), 0)
  assert.equal(ai.step(1.2, false), 0)
  ai.step(2.2, false)
  assert.equal(ai.axis, 0)
  ai.step(2.8, false)
  assert.notEqual(ai.axis, 0)
  ai.observe(3)
  assert.equal(Math.abs(ai.step(3.5, false)), 1)
  const easy = createCpuMovement('EASY', () => .05)
  easy.reset()
  easy.observe(0)
  assert.equal(easy.step(.8, false), 0)
  assert.notEqual(easy.axis, 0)
  assert.equal(cpuMovementSettings.HARD.reaction, .25)
  const stubborn = createCpuMovement('NORMAL', () => .99)
  stubborn.reset()
  stubborn.step(.76, false)
  assert.notEqual(stubborn.axis, 0)
  stubborn.step(2.36, false)
  assert.notEqual(stubborn.axis, 0)
  stubborn.step(3.96, false)
  assert.equal(stubborn.axis, 0, 'even an unfavorable random sequence includes a pause')
})

test('a stationary target position is snapshotted and moving CPU is tracked only by homing', () => {
  const pair = createDuelPositions(player, cpu)
  for (const homing of [false, true]) {
    pair.reset()
    const start = new Vector3(player.x, 1.18, player.z)
    const old = new Vector3(cpu.x, 1.18, cpu.z)
    const aim = createAim(old, homing)
    const path = makeFlight(start, old, null, null, .18, 0)
    const motion = pair.step(() => 0, f => 2.1 * f)
    const contact = createContact(false, 0)
    let previous = start, previousTarget = { x: old.x, y: old.y, z: old.z, radius: .4 }, landed = false
    for (let i = 1; i <= 30; i++) {
      const actor = motion(i / 30).cpu
      const center = { ...actor, y: 1.18, radius: .4 }
      const next = flightPoint(path, i / 30, .18)
      aim.steer(next, i / 30, center)
      landed ||= contact.sweep(previous, next, .18, [{ id: 'cpu', spheres: [center] }],
        { previous: [previousTarget] }).length > 0
      previous = next
      previousTarget = center
    }
    assert.equal(landed, homing)
    near(path.getPoint(1).distanceTo(old), 0)
  }
})

test('paper sway inverts the displayed transform and returns to rest without editing prior points', () => {
  const paper = createPaperSway()
  const original = Object.freeze({ x: 71, y: 146 })
  const width = 340, height = 240
  assert.deepEqual(paper.step(0, .2, width), { x: 0, y: 0, angle: 0 })
  let pose = paper.step(4, .22, width)
  for (const speed of [4, 4, -4, -4, 0]) {
    pose = paper.step(speed, .11, width)
    const cos = Math.cos(pose.angle), sin = Math.sin(pose.angle)
    const x = original.x - width / 2, y = original.y - height / 2
    const actual = toPaperLocal(width / 2 + pose.x + cos * x - sin * y,
      height / 2 + pose.y + sin * x + cos * y, width, height, pose)
    near(actual.x, original.x)
    near(actual.y, original.y)
    assert.ok(Math.hypot(pose.x, pose.y) < width * .02)
  }
  pose = paper.step(0, 1, width)
  near(pose.x, 0)
  near(pose.y, 0)
  near(pose.angle, 0)
  assert.deepEqual(original, { x: 71, y: 146 })
})

test('a projectile at the edge of the court retains the same curve in the translated facing frame', () => {
  const from = new Vector3(.8, 1.56, 5.34), to = new Vector3(0, 1.18, -5)
  const yaw = 1.87, center = new Vector3(2.4, 0, -.9), up = new Vector3(0, 1, 0)
  const world = (point: Vector3) => point.clone().applyAxisAngle(up, yaw).add(center)
  const base = makeFlight(from, to, null, null, .18, 0)
  const moved = makeFlight(world(from), world(to), null, null, .18, yaw)
  for (let i = 0; i <= 20; i++) near(moved.getPoint(i / 20).distanceTo(world(base.getPoint(i / 20))), 0)
})
