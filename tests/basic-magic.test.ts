import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAnalysisQueue, type Cast } from '../src/magic/analysis-queue.ts'
import { generateMagic } from '../src/magic/generate.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import type { AnalysisRequest, AnalysisResult } from '../src/recognition/protocol.ts'
import { point as p, ring, edges, single, makeSheet, examples } from './evaluation-fixtures.ts'

function analyze({ sheet, revision }: AnalysisRequest): AnalysisResult {
  const shapes = recognizeSheet(sheet)
  const structure = createRelationAnalyzer()(sheet, shapes)
  const evaluation = evaluateMagicCircle(sheet, shapes, structure)
  return {
    revision, shapes, structure, evaluation, magic: generateMagic(sheet, shapes, structure, evaluation),
    analysisMs: 0, relationMs: 0, evaluationMs: 0, magicMs: 0,
  }
}

const up = [p(145, 64), p(220, 185), p(75, 185)]
const down = up.map(({ x, y }) => p(x, 250 - y))
const path = (vertices: typeof up, wobble = 0) => single(edges(vertices, wobble))
const bar = [p(72, 140), p(224, 140)]
const base = (...paths: typeof up[]) => analyze({ revision: 0, sheet: makeSheet(...paths) }).magic

test('generates each elemental spell without an outer circle', () => {
  for (const [input, element, name] of [
    [[path(up)], 'fire', '火球'],
    [[path(down)], 'water', '水球'],
    [[path(up), bar], 'wind', '風弾'],
    [[path(down), bar], 'earth', '岩弾'],
  ] as const) {
    const magic = base(...input)
    assert.equal(magic.spells.length, 1)
    assert.deepEqual([magic.spells[0].element, magic.spells[0].name], [element, name])
    assert.deepEqual(magic.usedStrokeIds, input.map((_, i) => i))
    assert.deepEqual(magic.unusedStrokeIds, [])
    assert.ok(magic.spells[0].accuracy! > 80)
    assert.equal(magic.spells[0].complexity, magic.complexity)
  }
})

test('accepts distorted triangles, slight slant and short endpoints in either drawing order', () => {
  const tilted = [p(143, 62), p(219, 187), p(72, 194)]
  // Both ends are a few pixels inside their respective fitted sides.
  const crossbar = [p(103, 142), p(193, 149)]
  const turned = tilted.map(({ x, y }) => p(x, 264 - y))
  const turnedBar = crossbar.map(({ x, y }) => p(x, 264 - y))
  for (const [outline, line, element] of [[tilted, crossbar, 'wind'], [turned, turnedBar, 'earth']] as const) {
    for (const inputs of [[path(outline, 3), line], [[...line].reverse(), path(outline, 3).reverse()], [...edges(outline, 3), line]]) {
      const result = base(...inputs)
      assert.equal(result.spells[0].element, element)
      assert.equal(result.spells[0].reason.crossbar?.crossings.length, 2)
      assert.ok(result.spells[0].reason.crossbar!.missingLength > 0)
      assert.deepEqual(result.unusedShapeIds, [])
    }
  }
})

test('does not turn trajectory lines, detached marks or duplicate crossbars into elements', () => {
  for (const [line, isExtension] of [
    [[p(175, 142), p(253, 142)], true],
    [[p(240, 142), p(319, 142)], false],
    [[p(74, 72), p(224, 72)], false],
    [[p(80, 90), p(212, 183)], true],
    [[p(110, 145), p(182, 145)], false],
  ] as const) {
    const result = base(path(up), [...line])
    assert.equal(result.spells[0].element, 'fire')
    assert.deepEqual(result.unusedStrokeIds, isExtension ? [] : [1])
    assert.equal(result.spells[0].behavior?.delivery, isExtension ? 'laser' : 'projectile')
  }
  const result = base(path(up), bar, [p(70, 152), p(224, 151)])
  assert.equal(result.spells[0].element, 'fire')
  assert.equal(result.spells[0].reason.ambiguousBars!.length, 2)
})

test('assigns a shared exterior circle to the clearly closer mark and keeps elemental components independent', () => {
  const smallUp = [p(104, 104), p(141, 170), p(68, 170)]
  const smallDown = [p(185, 104), p(251, 104), p(218, 166)]
  const result = base(ring(140, 143, 123), path(smallUp), path(smallDown), ring(315, 103, 25))
  assert.deepEqual(result.spells.map(spell => spell.element), ['fire', 'water'])
  assert.deepEqual(result.spells.map(spell => spell.borders.map(border => border.shapeId)), [['shape-0'], []])
  assert.deepEqual(result.borderShapeIds, ['shape-0'])
  assert.deepEqual(result.usedStrokeIds, [0, 1, 2])
  assert.deepEqual(result.unusedStrokeIds, [3])
  assert.deepEqual(result.unusedShapeIds, ['shape-3'])
})

test('keeps a shared horizontal stroke ambiguous and consumes no linking strokes', () => {
  const right = up.map(({ x, y }) => p(x + 118, y))
  const shared = base(path(up), path(right), [p(69, 146), p(338, 146)])
  assert.deepEqual(shared.spells.map(spell => spell.element), ['fire', 'fire'])
  assert.deepEqual(shared.unusedStrokeIds, [2])

  const left = [p(90, 85), p(133, 170), p(50, 170)]
  const other = [p(258, 90), p(297, 170), p(214, 170)]
  const sheet = makeSheet(path(left), path(other), [p(118, 140), p(229, 140)])
  const result = analyze({ revision: 0, sheet })
  assert.ok(result.structure.connections.connectorShapeIds.includes('shape-2'))
  assert.deepEqual(result.magic.spells.map(spell => spell.element), ['fire', 'fire'])
  assert.deepEqual(result.magic.unusedStrokeIds, [2])
})

test('generates every neutral definition with no elemental mark', () => {
  const radial = (count: number, radius = 60, rotation = -Math.PI / 2) => Array.from({ length: count }, (_, i) =>
    p(150 + radius * Math.cos(rotation + i * 2 * Math.PI / count), 145 + radius * Math.sin(rotation + i * 2 * Math.PI / count)))
  const star = Array.from({ length: 10 }, (_, i) => radial(10, i % 2 ? 27 : 62)[i])
  const cases = [
    [[p(70, 80)], '魔力弾'],
    [[p(35, 119), p(180, 125)], '魔力光線'],
    [ring(147, 145, 60), '魔力球'],
    [ring(150, 150, 70, 0, .54), '圧縮魔力弾'],
    [path([p(82, 80), p(217, 82), p(218, 166), p(84, 164)]), '魔力障壁'],
    [path([p(150, 67), p(210, 143), p(150, 225), p(90, 143)]), '魔力槍'],
    [path(radial(5)), '魔力強化'],
    [path(radial(6)), '魔力結界'],
    [path(star), '魔力爆発'],
    [Array.from({ length: 126 }, (_, i) => {
      const a = i * .094, r = 4 + .52 * i
      return p(150 + Math.cos(a) * r, 150 + Math.sin(a) * r)
    }), '魔力渦'],
    [Array.from({ length: 117 }, (_, i) => p(40 + i * 2, 140 + Math.sin(i / 116 * Math.PI * 4) * 27)), '魔力波'],
    [examples['smooth-unknown'].strokes[0].points, '未知の魔力'],
    [[p(50, 80), p(100, 142), p(155, 101), p(208, 162), p(264, 128)], '未知の魔力'],
  ] as const
  for (const [points, name] of cases) {
    const [spell] = base([...points]).spells
    assert.equal(spell.element, 'neutral')
    assert.equal(spell.name, name)
  }
})

function fixture() {
  const requests: AnalysisRequest[] = [], casts: Cast[] = []
  const queue = createAnalysisQueue(request => requests.push(request), () => {}, cast => casts.push(cast))
  async function next(count: number) {
    for (let i = 0; i < 20 && requests.length < count; i++) await new Promise(resolve => setTimeout(resolve, 2))
    assert.equal(requests.length, count)
    return requests[count - 1]
  }
  return { queue, requests, casts, next }
}

test('reuses a ready draft when cast and keeps the result after clearing the next paper', async () => {
  const { queue, requests, casts, next } = fixture()
  const sheet = makeSheet(path(up))
  queue.update(sheet)
  queue.receive(analyze(await next(1)))
  assert.equal(queue.draft?.magic.spells[0].name, '火球')
  queue.release(sheet)
  queue.update()
  assert.equal(queue.draft, undefined)
  assert.equal(casts.length, 1)
  assert.equal(queue.latestCast?.analysis?.magic.spells[0].id, 'cast-1:magic-shape-0')
  assert.equal(requests.length, 1)
})

test('prioritizes quick casts and ignores stale drafts while the next paper is editable', async () => {
  const { queue, casts, next } = fixture()
  const initial = makeSheet(path(up))
  queue.update(initial)
  const stale = await next(1)
  initial.strokes.push(makeSheet([], bar).strokes[1])
  queue.update(initial)
  queue.release(initial)
  const second = makeSheet(path(down))
  queue.update(second)
  queue.release(second)
  const third = makeSheet([p(60, 60)])
  queue.update(third)
  assert.equal(queue.latestCast?.id, 2)
  assert.equal(queue.latestCast?.status, 'pending')
  assert.equal(stale.sheet.strokes.length, 1)
  queue.receive(analyze(stale))
  assert.equal(casts.length, 0)
  const first = await next(2)
  queue.receive(analyze(stale))
  assert.equal(casts.length, 0)
  queue.receive(analyze(first))
  assert.equal(casts[0].analysis?.magic.spells[0].name, '風弾')
  assert.equal(queue.latestCast?.status, 'pending')
  queue.receive(analyze(await next(3)))
  assert.equal(queue.latestCast?.analysis?.magic.spells[0].name, '水球')
  queue.receive(analyze(await next(4)))
  assert.equal(queue.draft?.magic.spells[0].name, '魔力弾')
  assert.deepEqual(casts.map(cast => cast.id), [1, 2])
  assert.deepEqual(casts.map(cast => cast.sheet.strokes.length), [2, 1])
})

test('promotes an in-flight request, and undo or clear invalidates only edited previews', async () => {
  const { queue, casts, requests, next } = fixture()
  const sheet = makeSheet(path(up), bar)
  queue.update(sheet)
  const wind = await next(1)
  sheet.strokes.pop()
  queue.update(sheet)
  queue.receive(analyze(wind))
  assert.equal(queue.draft, undefined)
  const fire = await next(2)
  queue.release(sheet)
  queue.update()
  queue.receive(analyze(fire))
  assert.equal(casts[0].analysis?.magic.spells[0].name, '火球')
  assert.equal(requests.length, 2)
  queue.update(makeSheet(bar))
  const pending = await next(3)
  queue.update()
  queue.receive(analyze(pending))
  assert.equal(queue.draft, undefined)
  assert.equal(queue.latestCast?.id, 1)
})

test('does not reuse a cached result if the supplied paper contains a different stroke list', async () => {
  const { queue, casts, next } = fixture()
  const sheet = makeSheet(path(up))
  queue.update(sheet)
  queue.receive(analyze(await next(1)))
  sheet.strokes.push(makeSheet([], bar).strokes[1])
  queue.release(sheet)
  assert.equal(casts.length, 0)
  queue.receive(analyze(await next(2)))
  assert.equal(casts[0].analysis?.magic.spells[0].name, '風弾')
})
