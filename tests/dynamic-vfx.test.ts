import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSheetAnalyzer } from '../src/recognition/analyze.ts'
import { baseVisual, visualPower, visualProfile, visualRandom } from '../src/casting/vfx-profile.ts'
import { createQuality } from '../src/casting/quality.ts'
import { examples, edges, makeSheet, point, single } from './evaluation-fixtures.ts'

const analyze = createSheetAnalyzer()
const fire = analyze({ revision: 1, sheet: examples['clean-triangle'] }).magic.spells[0]

test('visual parameters preserve resolved behavior and do not mutate combat settings', () => {
  const authored = analyze({ revision: 2, sheet: examples.combined }).magic.spells[0]
  const snapshot = structuredClone(authored)
  const visual = visualProfile(authored, { size: { width: 130, height: 90 } }, 75)
  assert.ok(visual.aspect > 1)
  assert.deepEqual(visual.aids, authored.behavior?.aids ?? [])
  assert.deepEqual(visual.effects, authored.behavior?.effects ?? [])
  assert.deepEqual(visual.applications, authored.behavior?.applications ?? [])
  assert.deepEqual(visual.positions, authored.behavior?.shots ?? [])
  assert.equal(visual.trajectory, authored.behavior?.trajectory)
  assert.equal(visual.homing, authored.behavior?.homingTrajectory)
  assert.deepEqual(authored, snapshot)
  assert.equal(baseVisual(fire), 'fire')
  const evolution = analyze({ revision: 3, sheet: makeSheet(
    single(edges([point(154, 62),point(222,190),point(80,190)])),
    single(edges([point(193, 76),point(252,203),point(113,203)]))
  ) }).magic.spells.find(spell => (spell.evolution?.stage ?? 0) > 1)
  assert.ok(evolution)
  assert.equal(baseVisual(evolution), null)
})

test('accuracy and span affect visuals and extreme inputs stay bounded', () => {
  const high = visualProfile({ ...fire, accuracy: 98 })
  const low = visualProfile({ ...fire, accuracy: 24 })
  assert.ok(low.drift > high.drift * 2)
  const large = visualProfile({ ...fire, combat: { ...fire.combat, normalizedSpan: .7 } })
  assert.ok(large.size > high.size)
  const extreme = visualProfile({ ...fire, accuracy: -Infinity, complexity: NaN,
    combat: { ...fire.combat, perShotPower: 1e9, normalizedSpan: Infinity, projectileSpeed: -999 }
  }, { size: { width: 1e24, height: 0 } }, -1)
  assert.equal(extreme.aspect, 1.31)
  assert.equal(extreme.precision, 0)
  assert.equal(extreme.power.strength, 1)
  assert.ok(Object.values(extreme.power).every(Number.isFinite))
  assert.deepEqual([visualPower(14).light, visualPower(14).wave, visualPower(14).recoil], [0, 0, 0])
  assert.ok(visualPower(15).light > 0 && visualPower(29).wave === 0 && visualPower(30).wave > 0)
  assert.ok(visualPower(100).reach > visualPower(45).reach)
})

test('visual variation is reproducible and independent of global random', () => {
  const old = Math.random
  let calls = 0
  try {
    Math.random = () => { calls++; return .5 }
    const rng = visualRandom(42), duplicate = visualRandom(42)
    const samples = Array.from({ length: 15 }, () => rng())
    assert.deepEqual(samples, Array.from({ length: 15 }, () => duplicate()))
    assert.equal(new Set(samples).size, 15)
    assert.equal(calls, 0)
  } finally { Math.random = old }
})

test('graphics quality honors saved modes, sustained real frame costs and a cooldown', () => {
  const quality = createQuality('low')
  assert.equal(quality.level, 0)
  for (let i = 0; i < 500; i++) quality.sample(15)
  assert.equal(quality.level, 0)
  quality.select('auto')
  assert.equal(quality.level, 2)
  quality.sample(2000)
  for (let i = 0; i < 70; i++) quality.sample(33)
  assert.equal(quality.level, 2)
  for (let i = 0; i < 70; i++) quality.sample(33)
  assert.equal(quality.level, 1)
  for (let i = 0; i < 50; i++) quality.sample(44)
  assert.equal(quality.level, 1)
  for (let i = 0; i < 720; i++) quality.sample(16)
  assert.equal(quality.level, 2)
  quality.select('ultra')
  assert.equal(quality.level, 3)
})
