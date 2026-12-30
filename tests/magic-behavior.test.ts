import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import { generateMagic } from '../src/magic/generate.ts'
import { distance, type Point } from '../src/recognition/geometry.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import { edges, makeSheet, point as p, ring, single, droplet, wave } from './evaluation-fixtures.ts'

const triangle = [p(165, 70), p(215, 157), p(115, 157)]
const mark = single(edges(triangle))
const low = [p(165, 142), p(165, 224)]
const normal = p(165, 113.5)
const shift = (points: Point[], x: number, y = 0) => points.map(point => p(point.x + x, point.y + y))

function generate(paths: Point[][], options?: {maxShots: number}, size = 400) {
  const sheet = { ...makeSheet(...paths), width: size, height: size }
  const shapes = recognizeSheet(sheet)
  const relations = createRelationAnalyzer()(sheet, shapes)
  const evaluation = evaluateMagicCircle(sheet, shapes, relations)
  return generateMagic(sheet, shapes, relations, evaluation, options)
}

function star(x: number, y: number, r: number) {
  return single(edges(Array.from({ length: 10 }, (_, i) => {
    const a = i * Math.PI / 5 - Math.PI / 2, radius = i % 2 ? r * 0.44 : r
    return p(x + Math.cos(a) * radius, y + Math.sin(a) * radius)
  })))
}

test('a former crossbar stays unused alongside a real extension', () => {
  const bar = [p(111, 131), p(219, 131)]
  const combined = generate([mark, bar, low])
  assert.equal(combined.spells[0].element, 'fire')
  assert.equal(combined.spells[0].behavior?.delivery, 'laser')
  assert.equal(combined.spells[0].behavior?.trajectory?.sourceShapeId, 'shape-2')
  assert.deepEqual(combined.usedStrokeIds, [0, 2])
})

test('maps vertical, horizontal and diagonal routes independently of the pen direction', () => {
  const cases = [
    [p(165, 21), ['up']], [p(165, 242), ['down']],
    [p(52, 126), ['left']], [p(273, 126), ['right']],
    [p(84, 38), ['up', 'left']], [p(248, 35), ['up', 'right']],
    [p(81, 210), ['down', 'left']], [p(245, 214), ['down', 'right']],
  ] as const
  for (const [tip, routes] of cases) {
    const start = p(165, 126)
    const [spell] = generate([mark, [start, tip]]).spells
    const trajectory = spell.behavior?.trajectory
    assert.equal(spell.behavior?.delivery, 'laser')
    assert.deepEqual(trajectory?.routes, routes)
    assert.ok(Math.abs(trajectory!.length - distance(start, tip)) < 1)
    assert.equal(trajectory?.curve.length, 20)
    assert.ok(Math.abs(Math.hypot(trajectory!.direction.x, trajectory!.direction.y) - 1) < .001)
    assert.deepEqual(generate([mark, [tip, start]]).spells[0].behavior?.trajectory, trajectory)
  }
})

test('preserves shot count, relative size, and straight-row or circular arrangements', () => {
  const row = generate([mark, ring(95, 197, 10), ring(165, 197, 14), ring(235, 197, 11)]).spells[0].behavior!
  assert.deepEqual(row.aids, ['multi-shot'])
  assert.deepEqual(row.shots.map(shot => shot.shapeId), ['shape-1', 'shape-2', 'shape-3'])
  assert.ok(row.shots[0].position.x < 0 && row.shots[1].position.x === 0 && row.shots[2].position.x > 0)
  assert.ok(row.shots.every(shot => Math.abs(shot.position.y - row.shots[0].position.y) < .002))
  assert.ok(row.shots[1].relativeSize! > row.shots[0].relativeSize!)
  const radial = generate([mark, ...Array.from({ length: 8 }, (_, i) => {
    const a = i * Math.PI / 4
    return ring(normal.x + 96 * Math.cos(a), normal.y + 96 * Math.sin(a), 8)
  })]).spells[0].behavior!
  assert.equal(radial.shots.length, 8)
  const radii = radial.shots.map(shot => Math.hypot(shot.position.x, shot.position.y))
  assert.ok(Math.max(...radii) - Math.min(...radii) < .003)
})

test('caps the salvo at twelve and keeps a configurable limit and explicit omissions', () => {
  const paths = [mark, ...Array.from({ length: 15 }, (_, i) => {
    const a = i * Math.PI * 2 / 15
    return ring(normal.x + 91 * Math.cos(a), normal.y + 91 * Math.sin(a), 7)
  })]
  const result = generate(paths)
  const behavior = result.spells[0].behavior!
  assert.equal(behavior.shots.length, 12)
  assert.equal(behavior.omittedShotCount, 3)
  assert.equal(result.unusedReasons.filter(item => item.reason === 'shot-limit').length, 3)
  assert.equal(generate(paths, { maxShots: 4 }).spells[0].behavior?.shots.length, 4)
})

test('distinguishes small circles, detached circles, and up to three distinct concentric outer circles', () => {
  for (const layers of [1, 2, 3, 4]) {
    const magic = generate([mark, ...[63, 79, 96, 112].slice(0, layers).map(r => ring(normal.x, normal.y + 8, r))])
    const behavior = magic.spells[0].behavior!
    assert.equal(behavior.outer.circleLayers, Math.min(layers, 3))
    assert.equal(behavior.outer.greatMagicCandidate, layers >= 3)
    assert.equal(behavior.shots[0].shapeId, null)
    if (layers === 4) assert.ok(magic.unusedReasons.some(item => item.reason === 'ring-limit'))
  }
  const repeated = generate([mark, ring(165, 121, 64), ring(166, 121, 64.6), ring(164, 120, 64.1), ring(315, 262, 34)])
  assert.equal(repeated.spells[0].behavior?.outer.circleLayers, 1)
  assert.equal(repeated.unusedReasons.filter(item => item.reason === 'same-ring').length, 2)
  assert.equal(repeated.unusedShapeIds.includes('shape-4'), true)
  assert.equal(generate([ring(315, 262, 34)]).spells[0].name, '魔力球')
})

test('combines a laser with a connected star and omits the connecting stroke as its own ray', () => {
  const paths = [mark, low, star(73, 220, 24), [p(124, 142), p(73, 197)]]
  const result = generate(paths)
  const behavior = result.spells[0].behavior!
  assert.equal(behavior.delivery, 'laser')
  assert.deepEqual(behavior.effects, [{ kind: 'blast', trigger: 'impact', sourceShapeId: 'shape-2' }])
  assert.ok(behavior.applications.some(item => item.role === 'blast' && item.shapeIds.includes('shape-3')))
  assert.equal(behavior.trajectory?.sourceShapeId, 'shape-1')
  assert.deepEqual(result.usedStrokeIds, [0, 1, 2, 3])
})

test('combines penetration, homing, and multi-shot without double-counting strokes', () => {
  const lines = [[p(151, 143), p(151, 226)], [p(181, 143), p(181, 230)]]
  const curved = Array.from({ length: 35 }, (_, i) => {
    const t = i / 34
    return p(207 + 81 * t, 148 - 95 * t * t)
  })
  const result = generate([mark, ...lines, curved, ring(234, 192, 12), ring(86, 191, 10)])
  const behavior = result.spells[0].behavior!
  assert.deepEqual(behavior.aids, ['penetration', 'homing', 'multi-shot'])
  assert.equal(behavior.shots.length, 2)
  assert.equal(behavior.homingTrajectory?.sourceShapeId, 'shape-3')
  assert.ok(behavior.homingTrajectory!.curvature > 0.025)
  assert.deepEqual(behavior.applications.find(item => item.role === 'penetrating-laser')?.shapeIds, ['shape-1', 'shape-2'])
  const claimed = behavior.applications.flatMap(item => item.shapeIds)
  assert.equal(new Set(claimed).size, claimed.length)
  const retraced = generate([mark, lines[0], [...lines[0]].reverse()])
  assert.deepEqual(retraced.spells[0].behavior?.aids, [])
})

test('chooses a stationary barrier over shots and laser, and records why', () => {
  const square = single(edges([p(88, 42), p(245, 42), p(245, 187), p(88, 187)]))
  const ellipse = ring(165, 131, 105, 0, .8)
  const shots = ring(175, 208, 10)
  const result = generate([mark, low, ellipse, square, shots])
  const behavior = result.spells[0].behavior!
  assert.equal(behavior.delivery, 'barrier')
  assert.deepEqual(behavior.outer.bonuses, ['durability'])
  assert.deepEqual(behavior.shots, [])
  assert.equal(result.unusedReasons.filter(item => item.reason === 'barrier-priority').length, 3)
  assert.deepEqual(generate([mark, ellipse]).spells[0].behavior?.outer.bonuses, ['speed'])
})

test('does not share a satellite or outer ring between equally plausible elemental marks', () => {
  const a = shift(mark, -44), b = shift(mark, 44)
  const result = generate([a, b, ring(165, 213, 11), ring(165, 120, 123)])
  assert.equal(result.spells.length, 2)
  assert.ok(result.spells.every(spell => spell.behavior?.shots[0].shapeId === null && !spell.behavior.outer.circleLayers))
  assert.deepEqual(result.unusedReasons.filter(item => item.reason === 'ambiguous-owner').map(item => item.shapeId).sort(),
    ['shape-2', 'shape-3'])
  const nearA = generate([shift(mark, -49), shift(mark, 104), ring(141, 190, 11)])
  assert.equal(nearA.spells[0].behavior?.shots[0].shapeId, 'shape-2')
  assert.equal(nearA.spells[1].behavior?.shots[0].shapeId, null)
})

test('adds absorption from an open spiral connected tip-to-tip alongside laser and explosion', () => {
  const spiral = Array.from({ length: 126 }, (_, i) => {
    const angle = Math.PI + (i - 125) * .094, radius = 4 + i * .52
    return p(270 + Math.cos(angle) * radius, 224 + Math.sin(angle) * radius)
  })
  const toSpiral = [p(190, 157), p(201, 224)]
  const toStar = [p(124, 142), p(73, 197)]
  const paths = [mark, low, star(73, 220, 24), toStar, spiral, toSpiral]
  for (const open of [spiral, [...spiral].reverse()]) {
    const result = generate([...paths.slice(0, 4), open, toSpiral])
    const behavior = result.spells[0].behavior!
    assert.equal(behavior.delivery, 'laser')
    assert.deepEqual(behavior.effects.map(effect => effect.kind), ['blast', 'suction'])
    assert.deepEqual(behavior.applications.find(item => item.role === 'suction')?.shapeIds, ['shape-4', 'shape-5'])
    assert.deepEqual(result.usedStrokeIds, [0, 1, 2, 3, 4, 5])
  }
  assert.deepEqual(generate([mark, spiral]).spells[0].behavior?.effects, [])
})

test('all four marks support rings, barriers, trajectories, salvos and linked effects', () => {
  const earth = single(edges([p(165, 68), p(219, 115), p(165, 164), p(111, 115)]))
  const cases = [
    { element: 'fire', ink: mark, anchors: [p(151, 157), p(179, 157)] },
    { element: 'water', ink: droplet(165, 113, 118, 99), anchors: [p(151, 160), p(179, 160)] },
    { element: 'wind', ink: wave(115, 114, 100, 15), anchors: [p(140, 129), p(190, 99)] },
    { element: 'earth', ink: earth, anchors: [p(151, 151), p(179, 151)] },
  ] as const
  const box = single(edges([p(99, 52), p(232, 52), p(232, 179), p(99, 179)]))
  const outer = ring(165, 116, 72)
  const targetStar = star(73, 239, 24)
  const spiral = Array.from({ length: 126 }, (_, i) => {
    const angle = Math.PI + (i - 125) * .094, radius = 4 + i * .52
    return p(300 + Math.cos(angle) * radius, 282 + Math.sin(angle) * radius)
  })
  for (const { element, ink, anchors: [a, b] } of cases) {
    function result(...paths: Point[][]) {
      const magic = generate([ink, ...paths])
      assert.deepEqual(magic.spells.map(spell => spell.element), [element])
      return magic.spells[0].behavior!
    }
    const straight = [a, p(a.x, 230)], parallel = [b, p(b.x, 230)]
    const curve = Array.from({ length: 33 }, (_, i) => {
      const t = i / 32
      return p(b.x + t * 112, b.y + 115 * t * t)
    })
    assert.equal(result().delivery, 'projectile')
    assert.equal(result(outer).outer.circleLayers, 1)
    assert.equal(result(box).delivery, 'barrier')
    const laser = result([...straight].reverse())
    assert.equal(laser.delivery, 'laser')
    assert.deepEqual(laser.trajectory?.routes, ['down'])
    assert.deepEqual(result(curve).aids, ['homing'])
    assert.deepEqual(result(straight, parallel).aids, ['penetration'])
    assert.equal(result(ring(100, 201, 10), ring(217, 201, 11)).shots.length, 2)
    assert.equal(result(targetStar, [a, p(73, 215)]).effects[0]?.kind, 'blast')
    assert.equal(result(spiral, [b, spiral.at(-1)!]).effects[0]?.kind, 'suction')
  }
})
