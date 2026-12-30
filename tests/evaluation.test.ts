import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import { rankFor } from '../src/evaluation/shape-quality.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import type { Sheet } from '../src/parchment/sheet.ts'
import { edges, examples, makeSheet, point, ring, single, triangleVertices } from './evaluation-fixtures.ts'

function run(sheet: Sheet) {
  const shapes = recognizeSheet(sheet)
  const structure = createRelationAnalyzer()(sheet, shapes)
  return evaluateMagicCircle(sheet, shapes, structure)
}

test('evaluates circle distortion separately from recognition and does not penalize a fitted ellipse', () => {
  const clean = run(examples['clean-circle']), warped = run(examples['warped-circle'])
  const ellipse = run(makeSheet(ring(160, 143, 74, 0, 0.55)))
  assert.equal(clean.shapes[0].kind, 'circle')
  assert.equal(warped.shapes[0].kind, 'circle')
  assert.ok(clean.accuracy! > warped.accuracy! + 9)
  assert.ok(clean.shapes[0].metrics.roundness! > warped.shapes[0].metrics.roundness!)
  assert.equal(ellipse.shapes[0].kind, 'ellipse')
  assert.equal(ellipse.shapes[0].metrics.roundness, undefined)
  assert.ok(ellipse.accuracy! >= 95)
  assert.notEqual(warped.accuracy, warped.recognitionConfidence)
})

test('distinguishes a bowed triangle from both a precise regular one and a precise scalene one', () => {
  const clean = run(examples['clean-triangle']), warped = run(examples['warped-triangle'])
  const scalene = run(makeSheet(single(edges([point(108, 49), point(253, 203), point(79, 181)]))))
  assert.equal(warped.shapes[0].kind, 'triangle-up')
  assert.equal(scalene.shapes[0].kind, 'triangle-up')
  assert.ok(clean.accuracy! > warped.accuracy! + 4)
  assert.ok(scalene.accuracy! > 90)
  assert.ok(scalene.shapes[0].metrics.sideUniformity! < clean.shapes[0].metrics.sideUniformity!)
  assert.ok(!scalene.shapes[0].breakdown.some(item => ['symmetry', 'sideUniformity'].includes(item.metric)))
})

test('evaluates an unknown motif on pen control and distinguishes it from scribbling', () => {
  const motif = run(examples['smooth-unknown']), scribble = run(examples.scribble)
  assert.equal(motif.shapes[0].kind, 'unknown')
  assert.equal(motif.recognitionConfidence, 0)
  assert.ok(motif.accuracy! >= 92)
  assert.ok(motif.accuracy! > scribble.accuracy! + 35)
  assert.ok(scribble.complexity < 12)
  assert.ok(scribble.geometry.backtrackRatio > motif.geometry.backtrackRatio)
})

test('reports symmetry of placement without making deliberate asymmetry a fault', () => {
  const outer = ring(175, 144, 84), dot = point
  const mirror = run(makeSheet(outer, [dot(127, 139)], [dot(223, 139)], [dot(175, 181)]))
  const asymmetric = run(makeSheet(outer, [dot(127, 124)], [dot(196, 164)], [dot(211, 197)]))
  assert.ok(mirror.geometry.mirrorSymmetry!.score > asymmetric.geometry.mirrorSymmetry!.score)
  assert.ok(Math.abs(mirror.accuracy! - asymmetric.accuracy!) <= 1)
  assert.equal(asymmetric.geometry.radialDistribution.reduce((sum, bin) => sum + bin.count, 0), 4)
})

test('rewards connected geometry and regions while capping duplicate ink', () => {
  const simple = run(examples['clean-circle'])
  const combined = run(examples.combined)
  const duplicate = run(examples['repeat-circle'])
  assert.ok(combined.complexity > simple.complexity + 10)
  assert.ok(duplicate.complexity <= simple.complexity + 1)
  assert.ok(duplicate.geometry.overlapRatio > 0.89)
  assert.equal(simple.geometry.closedRegions, 1)
  assert.equal(duplicate.geometry.closedFigures, 15)
  assert.equal(duplicate.geometry.closedRegions, 1)
  assert.ok(combined.geometry.closedRegions >= 3)
  assert.ok(combined.geometry.occupiedArea > combined.geometry.inkArea)
})

test('counts crossing-created regions separately from closed shapes', () => {
  const data = makeSheet(ring(145, 149, 63), ring(217, 149, 63))
  const report = run(data)
  assert.equal(report.geometry.closedFigures, 2)
  assert.equal(report.geometry.closedRegions, 3)
  assert.equal(report.geometry.intersections, 2)
  const single = run(makeSheet(ring(162, 145, 67).slice(0, 116)))
  assert.equal(single.geometry.closedFigures, 1)
  assert.equal(single.geometry.closedRegions, 0)
})

test('preserves scores across drawing direction, sampling density, and uniform screen scaling', () => {
  const base = examples['clean-circle']
  const normal = run(base)
  const reversed = run(makeSheet(ring(160, 143, 71).reverse()))
  const sparse = run(makeSheet(ring(160, 143, 71, 0, 1, 30)))
  const enlarged = run({
    width: base.width * 2.4, height: base.height * 2.4,
    strokes: base.strokes.map(stroke => ({
      id: stroke.id, points: stroke.points.map(p => ({ ...p, x: p.x * 2.4, y: p.y * 2.4 })),
    })),
  })
  for (const variant of [reversed, sparse, enlarged]) {
    assert.ok(Math.abs(normal.accuracy! - variant.accuracy!) < 1.5)
    assert.ok(Math.abs(normal.complexity - variant.complexity) < 1.5)
    assert.equal(variant.geometry.closedRegions, normal.geometry.closedRegions)
    assert.ok(Math.abs(normal.geometry.normalizedLength - variant.geometry.normalizedLength) < 0.01)
  }
})

test('evaluates one- and multi-stroke triangles consistently and retains original input', () => {
  const joined = makeSheet(...edges(triangleVertices))
  const original = structuredClone(joined)
  const one = run(examples['clean-triangle'])
  const three = run(joined)
  assert.equal(three.geometry.shapeCount, 1)
  assert.equal(three.geometry.strokeCount, 3)
  assert.ok(Math.abs(three.accuracy! - one.accuracy!) <= 2)
  assert.ok(Math.abs(three.complexity - one.complexity) <= 1)
  assert.deepEqual(joined, original)
})

test('returns bounded scores, reports an empty sheet, and uses the specified rank boundaries', () => {
  const empty = run(makeSheet())
  assert.equal(empty.accuracy, null)
  assert.equal(empty.rank, null)
  assert.equal(empty.complexity, 0)
  assert.deepEqual([100,95,94.9,85,84.9,70,69.9,50,49.9,30,29.9,15,14.9,0].map(rankFor),
    ['S','S','A','A','B','B','C','C','D','D','E','E','F','F'])
  for (const input of Object.values(examples)) {
    const report = run(input)
    for (const score of [report.accuracy, report.complexity, report.recognitionConfidence]) {
      assert.ok(score !== null && score >= 0 && score <= 100)
    }
  }
})

test('recovers rounded, split polygon corners without reclassifying smooth rounds or unknown arcs', () => {
  for (const [n, seed] of [[5, 38], [6, 4], [6, 6], [6, 25]]) {
    const vertices = Array.from({ length: n }, (_, i) => {
      const a = i * 2 * Math.PI / n - 1.57 + seed * 0.063, r = 64 + Math.sin(1.8 * i + seed) * 4
      return point(140 + Math.cos(a) * r, 150 + Math.sin(a) * r)
    })
    const path = vertices.flatMap((a, i) => Array.from({ length: 15 }, (_, j) => {
      const t = j / 15, b = vertices[(i + 1) % n], noise = 1.1 * Math.sin(j * 0.8 + seed) * Math.sin(Math.PI * t)
      return point(a.x + (b.x - a.x) * t + noise, a.y + (b.y - a.y) * t - noise)
    }))
    const seam = (seed * 17) % path.length
    const shifted = [...path.slice(seam), ...path.slice(0, seam + 1)]
    for (const order of [shifted, [...shifted].reverse()]) {
      assert.equal(recognizeSheet(makeSheet(order))[0].kind, n === 5 ? 'pentagon' : 'hexagon')
    }
  }
  assert.equal(recognizeSheet(examples['smooth-unknown'])[0].kind, 'unknown')
  assert.equal(recognizeSheet(examples['clean-circle'])[0].kind, 'circle')
  assert.equal(recognizeSheet(makeSheet(ring(140, 140, 68, 0, 0.49)))[0].kind, 'ellipse')
})

test('does not award complexity for heavily retracing a straight line and evaluates a small circle fairly', () => {
  const line = [point(31, 127), point(264, 127)]
  const simple = run(makeSheet(line))
  const repeated = run(makeSheet(...Array.from({ length: 24 }, (_, i) => i % 2 ? [...line].reverse() : line)))
  assert.ok(repeated.complexity <= simple.complexity + 1)
  assert.ok(repeated.geometry.overlapRatio > 0.9)
  assert.ok(repeated.geometry.backtrackRatio > 0.85)
  const small = run(makeSheet(ring(150, 130, 16)))
  assert.equal(small.shapes[0].kind, 'circle')
  assert.ok(Math.abs(small.accuracy! - run(examples['clean-circle']).accuracy!) < 1.5)
})

test('keeps a connector with equally close endpoint candidates independent', () => {
  const sheet = makeSheet(
    ring(72, 100, 28), ring(128, 100, 28), ring(100, 232, 31),
    [point(100, 100), point(100, 201)],
  )
  const shapes = recognizeSheet(sheet)
  const structure = createRelationAnalyzer()(sheet, shapes)
  assert.deepEqual(shapes.map(shape => shape.kind), ['circle', 'circle', 'circle', 'line'])
  assert.equal(structure.connections.edges.length, 0)
  assert.deepEqual(structure.connections.nodeIds, shapes.map(shape => shape.id))
})
