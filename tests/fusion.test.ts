import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import { createAnalysisQueue } from '../src/magic/analysis-queue.ts'
import { generateMagic } from '../src/magic/generate.ts'
import type { Sheet } from '../src/parchment/sheet.ts'
import type { Point } from '../src/recognition/geometry.ts'
import type { AnalysisRequest, AnalysisResult } from '../src/recognition/protocol.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import { droplet, edges, makeSheet, point as p, ring, single, wave } from './evaluation-fixtures.ts'

const fire = (x = 150, y = 145, scale = 1) => single(edges([
  p(x, y - 62 * scale), p(x + 66 * scale, y + 54 * scale), p(x - 66 * scale, y + 54 * scale),
]))
const earth = (x = 175, y = 146, scale = 1) => single(edges([
  p(x, y - 66 * scale), p(x + 65 * scale, y), p(x, y + 66 * scale), p(x - 65 * scale, y),
]))
const water = droplet(185, 146, 98, 112)
const wind = wave(63, 146, 182, 16)
const wobble = (path: Point[]) => path.map(({ x, y }, i) => p(x + Math.sin(i * .38) * .78, y + Math.cos(i * .31) * .7))

function analyze({ sheet, revision }: AnalysisRequest, relation = createRelationAnalyzer(), maxShots?: number): AnalysisResult {
  const shapes = recognizeSheet(sheet)
  const structure = relation(sheet, shapes)
  const evaluation = evaluateMagicCircle(sheet, shapes, structure)
  return { revision, shapes, structure, evaluation, magic: generateMagic(sheet, shapes, structure, evaluation, { maxShots }),
    analysisMs: 0, relationMs: 0, evaluationMs: 0, magicMs: 0 }
}
const generate = (...paths: Point[][]) => analyze({ sheet: makeSheet(...paths), revision: 1 }).magic

test('recognizes all six partial fusions in either drawing order, including jitter and reversed pen direction', () => {
  const recipes = [
    [fire(), water, 'steam'],
    [fire(), wind, 'lightning'],
    [fire(), earth(), 'lava'],
    [water, wind, 'ice'],
    [water, earth(), 'plant'],
    [wind, earth(), 'sand'],
  ] as const
  for (const [a, b, expected] of recipes) {
    for (const [first, second] of [[a, b], [b, a], [wobble(a), wobble(b).reverse()], [wobble(b), wobble(a).reverse()]]) {
      const { spells, fusionDecisions } = generate(first, second)
      assert.deepEqual(spells.map(spell => spell.element), [expected])
      assert.equal(fusionDecisions[0].result, 'fusion', expected)
      assert.equal(spells[0].behavior?.shots.length, 1)
      assert.deepEqual(spells[0].usedStrokeIds, [0, 1])
    }
  }
})

test('rejects tangent edges, a shallow incursion, and a shared outer circle as fusion evidence', () => {
  const base = fire()
  for (const y of [232, 230]) {
    const result = generate(base, earth(146, y, .5))
    assert.deepEqual(result.spells.map(spell => spell.element), ['fire', 'earth'])
    assert.equal(result.fusionDecisions[0].independentReason, 'slight-contact')
  }
  const shared = generate(fire(106, 146, .58), earth(226, 146, .55), ring(144, 143, 125, 1.2))
  assert.deepEqual(shared.spells.map(spell => spell.element), ['fire', 'earth'])
  assert.ok(shared.fusionDecisions.every(decision => decision.independentReason === 'shared-border-only'))
  assert.deepEqual(shared.borderShapeIds, ['shape-2'])
  const separate = generate(fire(94, 130, .55), earth(247, 145, .7))
  assert.ok(separate.fusionDecisions.every(decision => decision.independentReason === 'separate'))
})

test('containment uses the outer mark as primary regardless of drawing order', () => {
  const fireOutside = fire(153, 150, 1.38), earthInside = wobble(earth(153, 161, .37))
  const earthOutside = earth(153, 146, 1.55), fireInside = wobble(fire(153, 148, .45))
  for (const [outer, inner, primary, secondary, form] of [
    [fireOutside, earthInside, 'fire', 'earth', 'sphere'],
    [earthOutside, fireInside, 'earth', 'fire', 'projectile'],
  ] as const) {
    for (const paths of [[outer, inner], [inner, outer]]) {
      const result = generate(...paths)
      const [spell] = result.spells
      assert.equal(result.spells.length, 1)
      assert.equal(spell.element, 'lava')
      assert.equal(spell.form, form)
      assert.equal(spell.fusion?.result, 'containment')
      assert.equal(spell.fusion?.primary, primary)
      assert.equal(spell.fusion?.secondary, secondary)
      assert.equal(spell.reason.markId, `shape-${paths.indexOf(outer)}`)
    }
  }
})

test('uses the wind trace, including tolerant containment, and rejects a wave grazing the base', () => {
  const closed = fire(151, 145, 1.45)
  const inside = wobble(wave(115, 172, 70, 9))
  for (const paths of [[closed, inside], [inside, closed]]) {
    const [spell] = generate(...paths).spells
    assert.equal(spell.fusion?.primary, 'fire')
    assert.equal(spell.fusion?.secondary, 'wind')
  }
  const grazing = wave(104, 231, 108, 8)
  const result = generate(closed, grazing)
  assert.deepEqual(result.spells.map(spell => spell.element), ['fire', 'wind'])
  assert.equal(result.fusionDecisions[0].evidence[0].reason, 'slight-contact')
  const tipInside = wave(44, 158, 110, 9)
  const [partial] = generate(closed, tipInside).spells
  assert.equal(partial.fusion?.result, 'fusion')
  assert.equal(partial.fusion?.evidence[0].intersectionCount, 1)
})

test('retains unsupported mixed components, including retraced and distinct elemental marks', () => {
  for (const [patterns, spellCount] of [
    [[fire(), water, wind], 3],
    [[fire(), water, wind, earth()], 4],
    [[fire(), water, wobble(fire())], 2],
  ] as const) {
    for (const paths of [patterns, [...patterns].reverse()]) {
      const result = generate(...paths)
      assert.equal(result.spells.length, spellCount)
      assert.ok(result.spells.every(spell => !spell.fusion))
      assert.equal(result.fusionDecisions.length, 1)
      assert.equal(result.fusionDecisions[0].independentReason, 'three-or-more-marks')
      assert.equal(result.fusionDecisions[0].shapeIds.length, paths.length)
      assert.ok(result.fusionDecisions[0].evidence.length >= paths.length - 1)
    }
  }
})

const laser = [p(221, 155), p(314, 159)]
const parallel = [p(215, 173), p(304, 177)]
const satellites = [ring(106, 228, 9, .5), ring(242, 224, 10, .6)]
const homing = Array.from({ length: 49 }, (_, i) => {
  const t = i / 48
  return p(150 - 61 * t, 198 + 76 * t + 15 * Math.sin(Math.PI * t))
})

test('combines exterior, laser, penetration, homing and multi-shot once per source on one spell', () => {
  const outer = ring(165, 149, 110, 1.4)
  for (const marks of [[fire(), earth()], [earth(), fire()]]) {
    const paths = [...marks, laser, parallel, homing, ...satellites, outer]
    const result = generate(...paths)
    const [spell] = result.spells
    const behavior = spell.behavior!
    assert.equal(result.spells.length, 1)
    assert.equal(behavior.delivery, 'laser')
    assert.deepEqual(behavior.aids, ['penetration', 'homing', 'multi-shot'])
    assert.deepEqual(behavior.shots.map(shot => shot.shapeId), ['shape-5', 'shape-6'])
    assert.equal(behavior.outer.circleLayers, 1)
    assert.deepEqual(spell.fusion?.commonBorderIds, ['shape-7'])
    assert.equal(new Set(behavior.applications.flatMap(item => item.shapeIds)).size, 6)
    assert.equal(behavior.homingTrajectory?.sourceShapeId, 'shape-4')
    const capped = analyze({ sheet: makeSheet(...paths), revision: 0 }, undefined, 1).magic.spells[0].behavior!
    assert.equal(capped.shots.length, 1)
    assert.equal(capped.omittedShotCount, 1)
  }
})

test('barrier on one member overrides a ray and shots from the fused group', () => {
  const barrier = single(edges([p(80, 72), p(249, 76), p(251, 219), p(78, 216)], 2))
  const [spell] = generate(fire(), earth(), laser, homing, ...satellites, barrier).spells
  assert.equal(spell.element, 'lava')
  assert.equal(spell.behavior?.delivery, 'barrier')
  assert.deepEqual(spell.behavior.shots, [])
  assert.equal(spell.behavior.trajectory, null)
  assert.deepEqual(spell.behavior.outer.bonuses, ['durability'])
})

test('keeps linked explosion and suction motifs on the fused spell', () => {
  const triangle = single(edges([p(165, 70), p(215, 157), p(115, 157)]))
  const drop = droplet(190, 94, 74, 116)
  const star = single(edges(Array.from({ length: 10 }, (_, i) => {
    const angle = i * Math.PI / 5 - Math.PI / 2, radius = i % 2 ? 10.56 : 24
    return p(73 + Math.cos(angle) * radius, 220 + Math.sin(angle) * radius)
  })))
  const spiral = Array.from({ length: 126 }, (_, i) => {
    const angle = Math.PI + (i - 125) * .094, radius = 4 + i * .52
    return p(270 + Math.cos(angle) * radius, 224 + Math.sin(angle) * radius)
  })
  const result = generate(triangle, drop, [p(165, 142), p(165, 224)],
    star, [p(124, 142), p(73, 197)], spiral, [p(190, 157), p(201, 224)])
  const [spell] = result.spells
  assert.equal(result.spells.length, 1)
  assert.equal(spell.element, 'steam')
  assert.equal(spell.behavior?.delivery, 'laser')
  assert.deepEqual(spell.behavior.effects.map(({ kind, trigger }) => [kind, trigger]),
    [['blast', 'impact'], ['suction', 'impact']])
  assert.deepEqual(result.unusedStrokeIds, [])
})

test('draft edits, clearing and consecutive casts keep their own fusion decisions', async () => {
  const submissions: AnalysisRequest[] = []
  const casts: Array<[number, string[]]> = []
  const relation = createRelationAnalyzer()
  const queue = createAnalysisQueue(request => submissions.push(request), () => {}, cast => {
    casts.push([cast.id, cast.analysis!.magic.spells.map(spell => spell.element)])
  })
  async function next() {
    await new Promise(resolve => setTimeout(resolve, 5))
    const request = submissions.shift()
    assert.ok(request)
    queue.receive(analyze(request, relation))
  }

  const sheet: Sheet = makeSheet(fire(), water)
  queue.update(sheet)
  await next()
  assert.equal(queue.draft?.magic.spells[0].element, 'steam')
  const redo = sheet.strokes.pop()!
  queue.update(sheet)
  await next()
  assert.equal(queue.draft?.magic.spells[0].element, 'fire')
  sheet.strokes.push(redo)
  queue.update(sheet)
  await next()
  assert.equal(queue.draft?.magic.spells[0].element, 'steam')
  queue.release(sheet)
  queue.release(makeSheet(fire(), wind))
  queue.release(makeSheet(fire(80, 145, .55), earth(253, 146, .65)))
  await next()
  await next()
  assert.deepEqual(casts, [[1, ['steam']], [2, ['lightning']], [3, ['fire', 'earth']]])
  queue.update(undefined)
  assert.equal(queue.draft, undefined)
})
