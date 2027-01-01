import assert from 'node:assert/strict'
import { test } from 'node:test'
import { synchronizeCasts, type PaperArrival } from '../src/casting/sync.ts'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import { createAnalysisQueue } from '../src/magic/analysis-queue.ts'
import { accuracyMultiplier, calculateCombat, hitStun } from '../src/magic/combat.ts'
import type { MagicBehavior } from '../src/magic/behavior.ts'
import type { Element } from '../src/magic/definitions.ts'
import { generateMagic } from '../src/magic/generate.ts'
import type { Sheet } from '../src/parchment/sheet.ts'
import type { AnalysisRequest, AnalysisResult } from '../src/recognition/protocol.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import { edges, examples, makeSheet, point as p, ring, single } from './evaluation-fixtures.ts'

const standard = { element: 'fire', form: 'projectile', accuracy: 50, normalizedSpan: .37, complexity: 0 } as const
const triangle = single(edges([p(165, 70), p(215, 157), p(115, 157)]))
const shifted = (x: number, y: number, scale = 1) => triangle.map(a => p(x + (a.x - 165) * scale, y + (a.y - 113) * scale))

function analyze({ sheet, revision }: AnalysisRequest): AnalysisResult {
  const shapes = recognizeSheet(sheet)
  const structure = createRelationAnalyzer()(sheet, shapes)
  const evaluation = evaluateMagicCircle(sheet, shapes, structure)
  return { revision, shapes, structure, evaluation, magic: generateMagic(sheet, shapes, structure, evaluation),
    analysisMs: 0, relationMs: 0, evaluationMs: 0, magicMs: 0 }
}
const generate = (sheet: Sheet) => analyze({ sheet, revision: 0 }).magic
const basicBehavior = generate(makeSheet(triangle)).spells[0].behavior!
function shots(count: number): MagicBehavior {
  return { ...basicBehavior, shots: Array.from({ length: count }, () => basicBehavior.shots[0]),
    aids: count > 1 ? ['multi-shot'] : [] }
}

test('uses the prototype power for all 19 elements and both evolution multipliers', () => {
  const expected: Record<Element, number> = {
    neutral: 8, fire: 20, water: 16, wind: 12, earth: 28,
    steam: 25, lightning: 32, lava: 40, ice: 25, plant: 22, sand: 30,
    flame: 30, inferno: 40, torrent: 24, tsunami: 32, gale: 18, tempest: 24, boulder: 42, terra: 56,
  }
  for (const [element, power] of Object.entries(expected)) {
    const [spell] = calculateCombat([{ ...standard, element: element as Element }], true).stats
    assert.equal(spell.finalPower, power, element)
    assert.equal(spell.perShotPower, power)
    assert.equal(spell.maxTotalPower, power)
  }
})

test('interpolates rank anchors and uses an inclusive 15-point success threshold', () => {
  for (const [score, factor] of [[15, .8], [30, .9], [50, 1], [70, 1.1], [85, 1.2], [95, 1.3], [100, 1.3]]) {
    assert.equal(accuracyMultiplier(score), factor)
    assert.ok(Math.abs(accuracyMultiplier(score - .01) - accuracyMultiplier(score + .01)) < .001)
  }
  const stats = calculateCombat([14.9, 15, 50, 100].map(accuracy => ({ ...standard, accuracy })), true).stats
  assert.deepEqual(stats.map(item => item.activation.success), [false, true, true, true])
  assert.equal(stats[0].maxTotalPower, 0)
  for (let i = 1; i < stats.length; i++) assert.ok(stats[i].perShotPower > stats[i - 1].perShotPower)
  assert.deepEqual(hitStun(14.99), { canStagger: false, seconds: 0, threshold: 15 })
  assert.deepEqual(hitStun(15), { canStagger: true, seconds: .2, threshold: 15 })
})

test('uses actual ink quality for failure, unknown shapes, and blank papers', () => {
  const rough = generate(examples.scribble)
  assert.equal(rough.spells[0].combat.activation.reason, 'low-accuracy')
  assert.equal(rough.activation.result, 'failed')
  assert.equal(rough.paperOutput.maxTotalPower, 0)
  const smooth = analyze({ sheet: examples['smooth-unknown'], revision: 1 })
  assert.equal(smooth.shapes[0].kind, 'unknown')
  assert.equal(smooth.magic.spells[0].combat.activation.success, true)
  assert.equal(generate(makeSheet()).activation.result, 'blank')
})

test('isolates unrelated rough marks and keeps successful spells on partial papers', () => {
  const scribble = examples.scribble.strokes[0].points
  const rough = scribble.map(a => p(a.x * .6 - 8, a.y * .6 + 62))
  const clean = shifted(270, 130)
  const pure = generate(makeSheet(clean))
  const withInk = generate(makeSheet(rough, clean))
  assert.equal(withInk.spells.length, 1)
  assert.equal(withInk.spells[0].combat.activation.success, true)
  assert.equal(withInk.spells[0].combat.accuracy, pure.spells[0].combat.accuracy)
  const mixed = generate(makeSheet(rough, ring(266, 131, 31)))
  assert.equal(mixed.activation.result, 'partial')
  assert.equal(mixed.activation.successCount, 1)
  assert.equal(mixed.activation.failedCount, 1)
  assert.equal(mixed.spells[0].combat.perShotPower, 0)
  assert.ok(mixed.spells[1].combat.perShotPower > 0)
})

test('uses ordinary power for concentric layers while retaining the great-magic marker', () => {
  const borders = [ring(165, 122, 65), ring(165, 122, 80), ring(165, 122, 96)]
  let previous = 0
  for (let count = 0; count <= 3; count++) {
    const [spell] = generate(makeSheet(triangle, ...borders.slice(0, count))).spells
    assert.equal(spell.behavior?.outer.circleLayers, count)
    assert.equal(spell.behavior?.outer.greatMagicCandidate, count === 3)
    assert.equal(spell.combat.modifiers.border, [1, 1.12, 1.21, 1.27][count])
    assert.ok(spell.combat.finalPower > previous)
    previous = spell.combat.finalPower
  }
})

test('combines evolution, concentration, forms, speed reinforcement and reserved status metadata', () => {
  const evolve = generate(makeSheet(...[157, 165, 173, 181, 189].map(x => shifted(x, 113)))).spells[0].combat
  assert.equal(evolve.stage, 3)
  assert.equal(evolve.modifiers.evolution, 2)
  assert.ok(evolve.modifiers.diminishing > 1)
  assert.deepEqual(evolve.statusEffects, [{ kind: 'burn', chance: null, durationSeconds: null, magnitude: null }])
  const concentrated = generate(makeSheet(triangle, shifted(165, 132, .35))).spells[0].combat
  assert.equal(concentrated.stage, 1)
  assert.equal(concentrated.modifiers.concentration, 1.12)
  const plain = calculateCombat([{ ...standard, behavior: basicBehavior }], true).stats[0]
  const sped = calculateCombat([{ ...standard, behavior: { ...basicBehavior,
    outer: { ...basicBehavior.outer, bonuses: ['speed'] } } }], true).stats[0]
  assert.equal(sped.projectileSpeed, plain.projectileSpeed! * 1.25)
  const laser = calculateCombat([{ ...standard, form: 'beam' }], true).stats[0]
  assert.equal(laser.delivery, 'laser')
  assert.equal(laser.projectileSpeed, null)
  const wall = calculateCombat([{ ...standard, form: 'barrier' }], true).stats[0]
  assert.equal(wall.shotCount, 0)
  assert.equal(wall.maxTotalPower, 0)
  assert.equal(wall.barrierDurability, 60)
  assert.equal(wall.hitStun.canStagger, false)
})

test('distributes volleys by square root and bases stun on one actual hit', () => {
  for (const n of [1, 3, 5, 12]) {
    const [spell] = calculateCombat([{ ...standard, behavior: shots(n) }], true).stats
    assert.ok(Math.abs(spell.maxTotalPower - 20 * Math.sqrt(n)) < 1e-10)
    assert.ok(Math.abs(spell.perShotPower * n - spell.maxTotalPower) < 1e-10)
    assert.equal(spell.hitStun.canStagger, n === 1)
  }
})

test('bounds many independent marks without altering their layout and caps stacked modifiers', () => {
  const paths = Array.from({ length: 48 }, (_, i) => shifted(26 + (i % 8) * 52, 25 + Math.floor(i / 8) * 51, .22))
  const magic = generate({ ...makeSheet(...paths), width: 420, height: 320 })
  assert.equal(magic.activation.successCount, 48)
  assert.ok(magic.paperOutput.multiplier < 1)
  assert.ok(magic.paperOutput.maxTotalPower <= 180)
  assert.ok(magic.spells.every(spell => spell.combat.shotCount === 1 && spell.launch))
  assert.ok(Math.abs(magic.spells.reduce((sum, spell) => sum + spell.combat.maxTotalPower, 0) - magic.paperOutput.limit) < 1e-9)

  const weapon = { ...shots(12), effects: [{ kind: 'blast', trigger: 'impact', sourceShapeId: 'star' },
    { kind: 'suction', trigger: 'impact', sourceShapeId: 'spiral' }] as MagicBehavior['effects'],
  outer: { ...basicBehavior.outer, circleLayers: 3, greatMagicCandidate: true } }
  const capped = calculateCombat([{ ...standard, element: 'terra', accuracy: 100, complexity: 100,
    normalizedSpan: 1, extraWeights: [.5, .25, .125, .0625], behavior: weapon }], true)
  assert.ok(capped.stats[0].modifiers.powerCap < 1)
  assert.ok(capped.stats[0].finalPower <= 28 * 3.6)
  assert.ok(Math.abs(capped.stats[0].maxTotalPower - 180) < 1e-9)
})

test('normalizes size at different resolutions and makes a small spell faster and narrower', () => {
  const original = makeSheet(triangle)
  const scaled = { width: original.width * 2, height: original.height * 2,
    strokes: original.strokes.map(stroke => ({ ...stroke, points: stroke.points.map(p => ({ ...p, x: p.x * 2, y: p.y * 2 })) })) }
  assert.deepEqual(generate(scaled).spells[0].combat, generate(original).spells[0].combat)
  const [small] = calculateCombat([{ ...standard, normalizedSpan: .15 }], true).stats
  const [large] = calculateCombat([{ ...standard, normalizedSpan: .62 }], true).stats
  assert.ok(small.projectileSpeed! > large.projectileSpeed!)
  assert.ok(small.attackRange < large.attackRange)
  assert.ok(small.finalPower < large.finalPower)
})

test('finalizes failure and a subsequent successful cast independently', async () => {
  const pending: AnalysisRequest[] = []
  const results: [number, string | undefined][] = []
  const sync = synchronizeCasts((cast, arrival) => results.push([cast.id, arrival.activation?.result]))
  const queue = createAnalysisQueue(request => pending.push(request), () => {}, (cast, sheet) => sync.accept(sheet, cast))
  const failed: PaperArrival = { sheet: examples.scribble, x: .5, y: .5, width: .3, aspect: 1, waiting: false }
  const successful = { ...failed, sheet: makeSheet(triangle) }
  sync.arrive(failed)
  queue.release(failed.sheet)
  queue.release(successful.sheet)
  for (let i = 0; i < 2; i++) {
    await new Promise(resolve => setTimeout(resolve, 5))
    const request = pending.shift()
    assert.ok(request)
    queue.receive(analyze(request))
  }
  assert.equal(failed.waiting, false)
  sync.arrive(successful)
  assert.deepEqual(results, [[1, 'failed'], [2, 'success']])
})
