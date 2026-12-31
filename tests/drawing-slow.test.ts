import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { flightPoint, makeFlight } from '../src/casting/trajectory.ts'
import { createDuelClock, drawingRate } from '../src/duel/clock.ts'
import { createContact, type HitTarget } from '../src/duel/collision.ts'
import { createCpu } from '../src/duel/cpu.ts'
import { createDuel, type DuelHit } from '../src/duel/state.ts'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, received ${actual}`)
}

test('drawing rates use linear interpolation and six real seconds integrate to 2.75 game seconds', t => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(drawingRate), [.1, .15, .25, .4, .6, .8, 1, 1])
  near(drawingRate(.5), .125)
  near(drawingRate(4.5), .7)
  for (const fps of [30, 60, 120]) {
    const clock = createDuelClock()
    clock.inkStart(0, 0, 0)
    let motionAt = 125, delivered = 0
    for (let i = 1; i <= fps * 6; i++) {
      const now = i * 1000 / fps
      while (motionAt <= now) {
        clock.inkMove(motionAt, motionAt / 10, 0)
        motionAt += 125
      }
      delivered += clock.tick(now)
    }
    near(clock.view.realSeconds, 6)
    near(clock.view.spent, 6)
    near(clock.view.rate, 1)
    near(delivered, 2.75)
    near(clock.seconds, 2.75)
    t.diagnostic(`${fps} fps: ${clock.view.realSeconds.toFixed(3)} real s, ${clock.seconds.toFixed(3)} game s`)
  }
})

test('grace connects strokes and recovery resumes from the remaining spent time', () => {
  const clock = createDuelClock()
  clock.inkStart(0, 0, 0)
  clock.inkEnd(250)
  clock.tick(600)
  assert.equal(clock.view.phase, 'grace')
  near(clock.view.spent, .6)
  clock.inkStart(650, 30, 12)
  near(clock.view.rate, drawingRate(.65))
  clock.inkEnd(900)
  clock.tick(1600)
  assert.equal(clock.view.phase, 'recovering')
  near(clock.view.spent, 1.2)
  near(clock.view.rate, 1)
  clock.inkStart(2100, 0, 0)
  near(clock.view.spent, .7)
  near(clock.view.rate, drawingRate(.7))
  clock.inkEnd(2100)
  clock.tick(4000)
  assert.equal(clock.view.phase, 'normal')
  near(clock.view.spent, 0)
})

test('a long stationary press and small jitter do not renew grace, but intentional travel can', () => {
  const clock = createDuelClock()
  clock.inkStart(0, 50, 50)
  for (let ms = 30; ms <= 600; ms += 30) {
    clock.inkMove(ms, 50 + Math.sin(ms) * 2, 50 + Math.cos(ms) * 2)
    clock.tick(ms)
  }
  assert.equal(clock.view.phase, 'recovering')
  near(clock.view.spent, .4)
  near(clock.view.rate, 1)
  clock.inkEnd(620)
  near(clock.view.rate, 1)
  clock.inkStart(700, 50, 50)
  clock.tick(1250)
  near(clock.view.rate, 1)
  clock.inkMove(1260, 57, 50)
  assert.equal(clock.view.phase, 'drawing')
  near(clock.view.rate, drawingRate(.74))
})

test('repeated short taps consume slow time, even without motion', () => {
  const clock = createDuelClock()
  for (let ms = 0; ms < 6000; ms += 200) {
    clock.inkStart(ms, 10, 10)
    clock.inkEnd(ms + 30)
  }
  near(clock.tick(6000), 2.75)
  near(clock.view.rate, 1)
  clock.inkStart(6100, 20, 20)
  near(clock.view.rate, 1)
})

test('sending a sheet cancels slow immediately without granting a fresh slow window', () => {
  const clock = createDuelClock()
  clock.inkStart(0, 0, 0)
  for (const ms of [250, 500, 750, 1000]) clock.inkMove(ms, ms / 10, 0)
  clock.inkEnd(1200)
  clock.release(1450)
  assert.equal(clock.view.phase, 'recovering')
  near(clock.view.rate, 1)
  near(clock.view.spent, 1.45)
  clock.inkStart(1500, 3, 4)
  near(clock.view.spent, 1.4)
  near(clock.view.rate, .19)
})

test('tab suspension freezes both clocks and grace; settlement clears slow without losing final timing', () => {
  const clock = createDuelClock()
  clock.reset(0)
  clock.inkStart(100, 0, 0)
  clock.inkEnd(200)
  clock.suspend(300)
  const hidden = clock.view
  clock.resume(60_000)
  clock.tick(60_000)
  assert.deepEqual(clock.view, hidden)
  clock.tick(60_200)
  near(clock.view.realSeconds, .5)
  near(clock.view.spent, .4)
  assert.equal(clock.view.phase, 'grace')
  clock.finish()
  assert.equal(clock.view.phase, 'normal')
  near(clock.view.rate, 1)
  near(clock.view.spent, 0)
  near(clock.view.realSeconds, .5)
  clock.reset(70_000)
  assert.deepEqual(clock.view, { realSeconds: 0, gameSeconds: 0, spent: 0, rate: 1, phase: 'normal' })
})

test('one clock slows CPU drawing and opposing flight sweeps, with damage and simultaneous KO at contact', () => {
  const clock = createDuelClock()
  const cpu = createCpu(() => {}, () => {}, () => 0)
  const duel = createDuel(() => {})
  duel.start(0)
  cpu.start(duel.state.round)
  clock.tick(0)
  cpu.step(clock.tick(3600))
  assert.equal(cpu.view.phase, 'draw')
  const progress = cpu.view.progress
  const shots = (['cpu', 'player'] as const).map((id, i) => {
    const start = new Vector3(i ? 8 : 0, 2, 0)
    const end = new Vector3(i ? 0 : 8, 2, 0)
    const curve = makeFlight(start, end, null, null, .18)
    const target: HitTarget = { id, spheres: [{ x: end.x, y: end.y, z: end.z, radius: .55 }] }
    return { curve, target, previous: start, contact: createContact(false, 0) }
  })
  let age = 0
  function simulate(now: number) {
    const dt = clock.tick(now)
    cpu.step(dt)
    age += dt
    const hits: DuelHit[] = []
    for (const shot of shots) {
      const point = flightPoint(shot.curve, Math.min(1, age / .6), .18)
      const results = shot.contact.sweep(shot.previous, point, .18, [shot.target])
      for (const result of results) for (const target of result.targets) hits.push({ target, damage: 300 })
      shot.previous = point
    }
    duel.hit(duel.state.round, hits, clock.seconds * 1000)
  }
  clock.inkStart(3600, 0, 0)
  clock.inkMove(3900, 20, 0)
  simulate(4100)
  near(age, .05625)
  near(cpu.view.progress - progress, age / 1.5)
  assert.deepEqual(duel.state.hp, { player: 300, cpu: 300 })
  clock.release(4100)
  simulate(4700)
  assert.deepEqual(duel.state.hp, { player: 0, cpu: 0 })
  assert.equal(duel.state.phase, 'draw')
})
