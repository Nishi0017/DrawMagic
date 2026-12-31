import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import { createAnalysisQueue } from '../src/magic/analysis-queue.ts'
import { generateMagic } from '../src/magic/generate.ts'
import type { Point } from '../src/recognition/geometry.ts'
import type { AnalysisRequest, AnalysisResult } from '../src/recognition/protocol.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import { droplet, edges, makeSheet, point as p, ring, single, wave } from './evaluation-fixtures.ts'

const triangle = single(edges([p(145, 69), p(210, 192), p(80, 192)]))
const marks = [
  [triangle, 'fire', 'flame', 'inferno'],
  [droplet(145, 140, 106, 130), 'water', 'torrent', 'tsunami'],
  [wave(63, 140, 152, 17), 'wind', 'gale', 'tempest'],
  [single(edges([p(145, 70), p(214, 140), p(145, 210), p(76, 140)])), 'earth', 'boulder', 'terra'],
] as const
const shift = (path: Point[], x: number, y = 0, wobble = 0) => path.map((a, i) =>
  p(a.x + x + wobble * Math.sin(i * .38), a.y + y + wobble * Math.cos(i * .31)))
const scale = (path: Point[], x: number, y: number, ratio: number) =>
  path.map(point => p(x + (point.x - 145) * ratio, y + (point.y - 140) * ratio))

function analyze({ sheet, revision }: AnalysisRequest, relation = createRelationAnalyzer()): AnalysisResult {
  const shapes = recognizeSheet(sheet)
  const structure = relation(sheet, shapes)
  const evaluation = evaluateMagicCircle(sheet, shapes, structure)
  return { revision, shapes, structure, evaluation, magic: generateMagic(sheet, shapes, structure, evaluation),
    analysisMs: 0, relationMs: 0, evaluationMs: 0, magicMs: 0 }
}
const generate = (...paths: Point[][]) => analyze({ sheet: makeSheet(...paths), revision: 1 }).magic

test('all four elements evolve at two and three marks and cap the stage at four or five', () => {
  for (const [mark, base, second, third] of marks) {
    const paths = [0, 8, 16, 24, 27].map((x, i) => shift(mark, x, i % 2 * .55, .6))
    for (const count of [2, 3, 4, 5]) {
      const sample = paths.slice(0, count)
      for (const input of [sample, [...sample].reverse().map(path => [...path].reverse())]) {
        const result = generate(...input)
        assert.equal(result.spells.length, 1, `${base} with ${count} marks`)
        const [spell] = result.spells
        assert.equal(spell.element, count === 2 ? second : third)
        assert.equal(spell.evolution?.baseElement, base)
        assert.equal(spell.evolution.stage, Math.min(3, count))
        assert.equal(spell.evolution.effectiveCount, count)
        assert.deepEqual(spell.evolution.diminishing,
          { extraCount: Math.max(0, count - 3), weights: [.5, .25].slice(0, Math.max(0, count - 3)) })
      }
    }
  }
})

test('retracing never adds an effective mark or a second shot', () => {
  for (const [mark, base, second] of marks) {
    const trace = shift(mark, 0, 0, .64).reverse()
    const [spell, extra] = generate(mark, trace).spells
    assert.equal(extra, undefined)
    assert.equal(spell.element, base)
    assert.equal(spell.evolution?.effectiveCount, 1)
    assert.equal(spell.evolution.tracedShapeIds.length, 1)
    assert.equal(spell.evolution.sourceShapeIds.length, 1)
    assert.equal(spell.behavior?.shots.length, 1)
    assert.equal(generate(mark, trace, shift(mark, 12)).spells[0].element, second)
  }
})

test('nested closed marks concentrate on the outer contour and never raise its stage', () => {
  for (const [mark, base] of marks.filter(([, base]) => base !== 'wind')) {
    const inner = scale(mark, 144, 153, .36), smaller = scale(mark, 144, 157, .13)
    for (const [first, second, third, outerId] of [[mark, inner, smaller, 'shape-0'], [smaller, inner, mark, 'shape-2']] as const) {
      const result = generate(first, second, third)
      const [spell] = result.spells
      assert.equal(result.spells.length, 1)
      assert.equal(spell.element, base)
      assert.equal(spell.reason.markId, outerId)
      assert.equal(spell.evolution?.result, 'concentration')
      assert.equal(spell.evolution.effectiveCount, 3)
      assert.equal(spell.evolution.stage, 1)
    }
  }
})

test('light contact and a wind crossing without sustained shared ink stay independent', () => {
  const grazing = generate(triangle, shift(triangle, 120, 0, .4))
  assert.deepEqual(grazing.spells.map(spell => spell.element), ['fire', 'fire'])
  assert.ok(grazing.evolutionDecisions[0].evidence.some(pair => pair.relation === 'slight-contact'))
  const rotated = marks[2][0].map(({ x, y }) => p(139 + (y - 140), 135 + (x - 139)))
  const wind = generate(marks[2][0], rotated)
  assert.deepEqual(wind.spells.map(spell => spell.element), ['wind', 'wind'])
  assert.ok(wind.evolutionDecisions[0].evidence.some(pair => pair.intersections === 1))
})

test('a chain forms one pair, while separated clusters evolve separately', () => {
  const chain = [0, 52, 104].map(x => shift(triangle, x, 0, .6))
  for (const paths of [chain, [...chain].reverse()]) {
    const result = generate(...paths)
    assert.deepEqual(result.spells.map(spell => spell.element).sort(), ['fire', 'flame'])
    assert.ok(result.evolutionDecisions.some(decision => decision.exclusions.some(item => item.reason === 'group-overlap')))
    const evolved = result.spells.find(spell => spell.element === 'flame')!
    assert.ok(evolved.launch!.position.x < 0)
  }
  const clusters = [scale(triangle, 87, 135, .55), scale(triangle, 100, 135, .55),
    ...[223, 237, 251].map(x => scale(triangle, x, 145, .65))]
  const result = generate(...clusters)
  assert.deepEqual(result.spells.map(spell => spell.element), ['flame', 'inferno'])
  assert.ok(result.spells[0].launch!.position.x < result.spells[1].launch!.position.x)
})

test('uses the existing auxiliary rules for an evolved group and keeps barrier priority', () => {
  const second = shift(triangle, 28, 0, 1)
  const straight = [p(176, 186), p(172, 264)]
  const circles = [ring(93, 224, 8), ring(218, 219, 9)]
  const outer = ring(161, 137, 100)
  const behavior = generate(triangle, second, straight, ...circles, outer).spells[0].behavior!
  assert.equal(behavior.delivery, 'laser')
  assert.equal(behavior.outer.circleLayers, 1)
  assert.deepEqual(behavior.aids, ['multi-shot'])
  assert.equal(behavior.shots.length, 2)
  assert.equal(behavior.trajectory?.sourceShapeId, 'shape-2')
  const barrier = single(edges([p(74, 59), p(247, 58), p(247, 208), p(73, 208)], 2))
  const [spell] = generate(triangle, second, straight, ...circles, barrier).spells
  assert.equal(spell.element, 'flame')
  assert.equal(spell.behavior?.delivery, 'barrier')
  assert.equal(spell.behavior.shots.length, 0)
})

test('retains linked explosion and suction once on the evolved spell', () => {
  const mark = single(edges([p(165, 70), p(215, 157), p(115, 157)]))
  const star = single(edges(Array.from({ length: 10 }, (_, i) => {
    const angle = i * Math.PI / 5 - Math.PI / 2, radius = i % 2 ? 24 * .44 : 24
    return p(73 + Math.cos(angle) * radius, 220 + Math.sin(angle) * radius)
  })))
  const spiral = Array.from({ length: 126 }, (_, i) => {
    const angle = Math.PI + (i - 125) * .094, radius = 4 + i * .52
    return p(270 + Math.cos(angle) * radius, 224 + Math.sin(angle) * radius)
  })
  const drawings = [mark, shift(mark, 20, -15)]
  for (const input of [drawings, [...drawings].reverse()]) {
    const result = generate(...input, [p(165, 142), p(165, 224)],
      star, [p(124, 142), p(73, 197)], spiral, [p(190, 157), p(201, 224)])
    const [spell] = result.spells
    assert.equal(result.spells.length, 1)
    assert.equal(spell.element, 'flame')
    assert.equal(spell.behavior?.delivery, 'laser')
    assert.deepEqual(spell.behavior.effects.map(effect => [effect.kind, effect.trigger]),
      [['blast', 'impact'], ['suction', 'impact']])
    assert.deepEqual(result.unusedStrokeIds, [])
  }
})

test('independent horizontal, vertical, circular and asymmetric casts keep their layouts and sizes', () => {
  for (const order of [
    [[75, 142], [176, 142], [273, 142]],
    [[176, 57], [176, 142], [176, 237]],
    [[176, 63], [268, 162], [176, 232], [82, 162]],
    [[66, 62], [252, 85], [90, 235]],
  ]) {
    const result = generate(...order.map(([x, y], i) => scale(triangle, x, y, [.35, .62, .46, .5][i])))
    assert.equal(result.spells.length, order.length)
    assert.ok(result.spells.every(spell => spell.behavior?.shots.length === 1))
    for (const [i, spell] of result.spells.entries()) {
      assert.ok(Math.abs(spell.launch!.position.x - (order[i][0] / 360 - .5)) < .012)
      assert.ok(Math.abs(spell.launch!.position.y - (order[i][1] / 300 - .5)) < .04)
    }
    assert.ok(result.spells[0].launch!.sizeScale < result.spells[1].launch!.sizeScale)
  }
  assert.deepEqual(generate(triangle).spells[0].launch, { position: { x: 0, y: 0 }, sizeScale: 1 })
})

test('analysis tracks undo, redraw and consecutive casts without leaking evolution state', async () => {
  const submissions: AnalysisRequest[] = []
  const casts: string[][] = []
  const relation = createRelationAnalyzer()
  const queue = createAnalysisQueue(request => submissions.push(request), () => {}, cast => {
    casts.push(cast.analysis!.magic.spells.map(spell => spell.element))
  })
  async function next() {
    await new Promise(resolve => setTimeout(resolve, 5))
    const request = submissions.shift()
    assert.ok(request)
    queue.receive(analyze(request, relation))
  }
  const sheet = makeSheet(triangle, shift(triangle, 12), shift(triangle, 24))
  queue.update(sheet)
  await next()
  assert.equal(queue.draft?.magic.spells[0].element, 'inferno')
  const third = sheet.strokes.pop()!
  queue.update(sheet)
  await next()
  assert.equal(queue.draft?.magic.spells[0].element, 'flame')
  queue.release(sheet)
  queue.release({ ...sheet, strokes: [...sheet.strokes, third] })
  await next()
  assert.deepEqual(casts, [['flame'], ['inferno']])
  queue.update(undefined)
  assert.equal(queue.draft, undefined)
})
