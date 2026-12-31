import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAim, createContact, type HitTarget } from '../src/duel/collision.ts'
import { createDuel } from '../src/duel/state.ts'
import { createAnalysisQueue } from '../src/magic/analysis-queue.ts'
import { calculateCombat } from '../src/magic/combat.ts'
import { elementalMagic, evolvedMagic, fusionMagic, type Element } from '../src/magic/definitions.ts'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import { generateMagic } from '../src/magic/generate.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import type { AnalysisRequest, AnalysisResult } from '../src/recognition/protocol.ts'
import { makeSheet, point as p } from './evaluation-fixtures.ts'

const at = (x: number, y: number, z: number) => ({ x, y, z })
const cpu: HitTarget = { id: 'cpu', spheres: [{ ...at(0, 1.2, -8), radius: .35 }, { ...at(0, 1.7, -8), radius: .25 }] }
const player: HitTarget = { id: 'player', spheres: [{ ...at(0, 1.2, -10), radius: .35 }] }
const start = at(0, 1.2, -2), end = at(0, 1.2, -13)

test('uses 300 HP, records successful casts and clamps lethal damage to the remaining HP', () => {
  const duel = createDuel(() => {})
  assert.equal(duel.state.phase, 'ready')
  assert.deepEqual(duel.state.hp, { player: 300, cpu: 300 })
  assert.equal(duel.cast(0), false)
  duel.start(1000)
  assert.equal(duel.cast(0), true)
  assert.deepEqual(duel.hit(0, [{ target: 'cpu', damage: 280 }, { target: 'cpu', damage: 50 }], 1800), { cpu: 300, player: 0 })
  assert.equal(duel.state.phase, 'victory')
  assert.equal(duel.state.endedAt, 1800)
  assert.equal(duel.state.damageDealt, 300)
  assert.equal(duel.state.casts, 1)
  assert.equal(duel.cast(0), false)
  assert.equal(duel.hit(0, [{ target: 'player', damage: 400 }], 2200).player, 0)
  assert.equal(duel.state.hp.player, 300)
})

test('handles defeat and a simultaneous KO without favoring hit order', () => {
  const duel = createDuel(() => {})
  duel.start(0)
  duel.hit(0, [{ target: 'player', damage: 300 }], 50)
  assert.equal(duel.state.phase, 'defeat')
  for (const hits of [
    [{ target: 'cpu', damage: 310 }, { target: 'player', damage: 310 }],
    [{ target: 'player', damage: 310 }, { target: 'cpu', damage: 310 }],
  ] as const) {
    duel.prepare()
    duel.start(100)
    duel.hit(duel.state.round, hits, 200)
    assert.equal(duel.state.phase, 'draw')
    assert.deepEqual(duel.state.hp, { cpu: 0, player: 0 })
  }
})

test('restarts repeatedly and rejects attacks and casts tagged with a previous round', () => {
  const duel = createDuel(() => {})
  for (let i = 0; i < 3; i++) {
    const previous = duel.state.round
    duel.prepare()
    duel.start(i * 1000)
    assert.equal(duel.cast(previous), false)
    assert.equal(duel.hit(previous, [{ target: 'cpu', damage: 300 }], i * 1000).cpu, 0)
    const round = duel.state.round
    assert.deepEqual(duel.state.hp, { cpu: 300, player: 300 })
    assert.equal(duel.state.damageDealt, 0)
    assert.equal(duel.state.endedAt, null)
    assert.equal(duel.state.casts, 0)
    duel.cast(round)
    duel.hit(round, [{ target: 'cpu', damage: 300 }], i * 1000 + 50)
    assert.equal(duel.state.phase, 'victory')
  }
})

test('sweeps fast projectiles even when no sampled endpoint is inside the body', () => {
  const shot = createContact(false, 0)
  const hits = shot.sweep(start, end, .1, [cpu])
  assert.equal(hits.length, 1)
  assert.deepEqual(hits[0].targets, ['cpu'])
  assert.ok(Math.abs(hits[0].point.z + 7.55) < 1e-9)
  assert.ok(hits[0].stop)
  assert.deepEqual(shot.sweep(end, start, .1, [cpu]), [])
  assert.deepEqual(createContact(false, 0).sweep(at(1, 1.2, -2), at(1, 1.2, -13), .1, [cpu]), [])
  assert.deepEqual(createContact(false, 0).sweep(start, start, .1, [cpu]), [])
})

test('laser samples and penetrating attacks hit each target only once', () => {
  const beam = createContact(true, 0)
  const first = beam.sweep(start, at(0, 1.2, -8.1), .04, [player, cpu])
  assert.deepEqual(first.map(hit => hit.targets), [['cpu']])
  const second = beam.sweep(at(0, 1.2, -8.1), end, .04, [player, cpu])
  assert.deepEqual(second.map(hit => hit.targets), [['player']])
  assert.ok([...first, ...second].every(hit => !hit.stop))
  assert.deepEqual(beam.sweep(end, start, .04, [cpu, player]), [])
  const normalLaser = createContact(false, 0)
  assert.deepEqual(normalLaser.sweep(start, end, .04, [player, cpu]).map(hit => hit.targets), [['cpu']])
})

test('blasts hit nearby bodies after a miss without adding a second direct hit', () => {
  const blast = createContact(false, .58)
  const side = at(.8, 1.2, -8)
  assert.deepEqual(blast.sweep(at(.8, 1.2, -4), side, .1, [cpu]), [])
  assert.deepEqual(blast.finish(side, [cpu])?.targets, ['cpu'])
  assert.equal(blast.finish(side, [cpu]), null)
  assert.deepEqual(createContact(false, .2).finish(side, [cpu])?.targets, [])
  const direct = createContact(false, .62)
  assert.deepEqual(direct.sweep(start, end, .1, [cpu]).map(hit => hit.targets), [['cpu']])
  assert.equal(direct.finish(end, [cpu]), null)
})

test('retains the launch position of the target and updates only homing shots', () => {
  const target = at(0, 1, -8)
  const fixed = createAim(target, false), homing = createAim(target, true)
  target.x = 3
  const oldEndpoint = at(0, 1, -8), trackedEndpoint = at(0, 1, -8)
  fixed.steer(oldEndpoint, 1, target)
  homing.steer(trackedEndpoint, 1, target)
  assert.deepEqual(fixed.snapshot, at(0, 1, -8))
  assert.deepEqual(oldEndpoint, at(0, 1, -8))
  assert.deepEqual(trackedEndpoint, target)
  const inFlight = at(0, 1, -4)
  homing.steer(inFlight, .5, target)
  assert.equal(inFlight.x, .75)
})

test('all 19 Phase 3-D attributes use per-shot damage only when the attack hits', () => {
  const all: Element[] = ['neutral', ...Object.keys(elementalMagic) as Element[],
    ...Object.keys(fusionMagic) as Element[], ...Object.values(evolvedMagic).flat().map(value => value.element)]
  assert.equal(all.length, 19)
  for (const element of all) {
    const [stats] = calculateCombat([{ element, form: 'projectile', accuracy: 60, complexity: 20, normalizedSpan: .37 }], true).stats
    const duel = createDuel(() => {})
    duel.start(0)
    const contacts = createContact(false, 0).sweep(start, end, .15, [cpu])
    duel.hit(0, contacts.flatMap(hit => hit.targets.map(target => ({ target, damage: stats.perShotPower }))), 100)
    assert.ok(Math.abs(duel.state.hp.cpu - (300 - stats.perShotPower)) < 1e-9, element)
  }
  for (const form of ['projectile', 'barrier'] as const) {
    const [stats] = calculateCombat([{ element: 'fire', form, accuracy: form === 'projectile' ? 0 : 90,
      complexity: 0, normalizedSpan: .37 }], true).stats
    assert.equal(stats.perShotPower, 0)
  }
})

test('each shot in a salvo gets a separate sweep and only the bullets that hit cause damage', () => {
  const scene = [[start, end], [at(-1, 1.2, -2), at(-1, 1.2, -13)], [start, end]]
  const duel = createDuel(() => {})
  duel.start(0)
  const hits = scene.flatMap(([a, b]) => createContact(false, 0).sweep(a, b, .1, [cpu]))
  duel.hit(0, hits.flatMap(hit => hit.targets.map(target => ({ target, damage: 11.5 }))), 400)
  assert.equal(duel.state.hp.cpu, 277)
  assert.equal(duel.state.damageDealt, 23)
})

test('resets analysis state and ignores a worker response from the previous round', async () => {
  const requests: AnalysisRequest[] = []
  const casts: number[] = []
  const queue = createAnalysisQueue(request => requests.push(request), () => {}, cast => casts.push(cast.id))
  const sheet = makeSheet([p(120, 130)])
  function answer({ sheet, revision }: AnalysisRequest): AnalysisResult {
    const shapes = recognizeSheet(sheet)
    const structure = createRelationAnalyzer()(sheet, shapes)
    const evaluation = evaluateMagicCircle(sheet, shapes, structure)
    return { revision, shapes, structure, evaluation, magic: generateMagic(sheet, shapes, structure, evaluation),
      analysisMs: 0, relationMs: 0, evaluationMs: 0, magicMs: 0 }
  }
  queue.release(sheet)
  await new Promise(resolve => setTimeout(resolve, 10))
  const old = requests.shift()!
  queue.release(makeSheet([p(130, 130)]))
  queue.reset()
  queue.release(makeSheet([p(140, 130)]))
  await new Promise(resolve => setTimeout(resolve, 10))
  const current = requests.shift()!
  queue.receive(answer(old))
  assert.deepEqual(casts, [])
  queue.receive(answer(current))
  assert.deepEqual(casts, [1])
  assert.equal(queue.latestCast?.analysis?.revision, current.revision)
  assert.equal(requests.length, 0)
})
