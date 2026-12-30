import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Sheet } from '../src/parchment/sheet.ts'
import type { Point } from '../src/recognition/geometry.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'

const p = (x: number, y: number): Point => ({ x, y })
const range = (size: number, fn: (i: number) => Point) => Array.from({ length: size }, (_, i) => fn(i))
const circle = (rx = 57, ry = rx, start = 0, sweep = 2 * Math.PI, tilt = 0) => range(113, i => {
  const a = start + sweep * i / 112
  const x = rx * Math.cos(a) + 0.9 * Math.sin(i * 1.9)
  const y = ry * Math.sin(a) + 0.75 * Math.cos(i * 2.7)
  return p(150 + x * Math.cos(tilt) - y * Math.sin(tilt), 150 + x * Math.sin(tilt) + y * Math.cos(tilt))
})
const closed = (path: Point[]) => [...path, path[0]]
const polygon = (sides: number, start = -Math.PI / 2, radius = 60) => range(sides, i => {
  const t = start + 2 * Math.PI * i / sides
  return p(150 + radius * Math.cos(t), 150 + radius * Math.sin(t))
})
const ink = (vertices: Point[]) => [vertices[0], ...vertices.slice(1).flatMap((v, i) => range(13, k => {
  const t = (k + 1) / 13, previous = vertices[i], noise = Math.sin(Math.PI * t) * Math.sin(k * 2) * 1.1
  return p(previous.x + (v.x - previous.x) * t + noise, previous.y + (v.y - previous.y) * t - noise)
}))]
const triangle = [p(140, 76), p(214, 180), p(91, 186)]
const star = range(10, i => polygon(10, -Math.PI / 2, i % 2 ? 27 : 65)[i])
const sheet = (...paths: (readonly Point[])[]): Sheet => ({
  width: 360, height: 300,
  strokes: paths.map((points, id) => ({ id, points: points.map((point, i) => ({ ...point, time: 1000 * id + i * 7 })) })),
})
const kind = (path: readonly Point[]) => recognizeSheet(sheet(path))[0].kind

test('recognizes dots, lines, circles, ellipses, and common polygons with hand-like variation', () => {
  const cases = [
    ['dot', [p(130, 90), p(131, 91), p(130, 90)]],
    ['line', ink([p(48, 124), p(111, 126), p(176, 128)])],
    ['circle', circle()],
    ['ellipse', circle(68, 32, 1.1, Math.PI * 2, 0.56)],
    ['triangle-up', ink(closed(triangle))],
    ['triangle-down', ink(closed(triangle.map(({ x, y }) => p(x, 300 - y))))],
    ['quadrilateral', ink(closed([p(80, 90), p(202, 92), p(208, 180), p(82, 184)]))],
    ['diamond', ink(closed([p(148, 67), p(204, 148), p(149, 222), p(93, 152)]))],
    ['pentagon', ink(closed(polygon(5)))],
    ['hexagon', ink(closed(polygon(6)))],
  ] as const
  for (const [expected, points] of cases) assert.equal(kind(points), expected, expected)
})

test('recognizes clearly drawn stars, waves, spirals and lightning in either direction', () => {
  const pentagon = polygon(5)
  const cases = [
    ['star', ink(closed(star))],
    ['star', ink(closed([0, 2, 4, 1, 3].map(i => pentagon[i])))],
    ['wave', range(117, i => p(40 + i * 2, 140 + Math.sin(i / 116 * Math.PI * 4) * 27 + Math.cos(i) * 0.7))],
    ['spiral', range(126, i => { const a = i * 0.094, r = 4 + i * 0.52; return p(150 + Math.cos(a) * r, 150 + Math.sin(a) * r) })],
    ['lightning', ink([p(50, 80), p(100, 142), p(155, 101), p(208, 162), p(264, 128)])],
  ] as const
  for (const [expected, path] of cases) {
    assert.equal(kind(path), expected, expected)
    assert.equal(kind([...path].reverse()), expected, `reverse ${expected}`)
  }
})

test('handles closure gaps, overlapping ends and changes of seam', () => {
  for (const start of [0, 0.7, 1.9, 4.2]) {
    for (const sweep of [6.09, -6.09, 6.39, -6.39]) {
      assert.equal(kind(circle(57, 55, start, sweep)), 'circle')
    }
    const points = ink(closed(triangle))
    const seam = Math.round(start * 6)
    const shifted = [...points.slice(seam, -1), ...points.slice(0, seam + 1)]
    assert.equal(kind(shifted), 'triangle-up')
    assert.equal(kind(shifted.reverse()), 'triangle-up')
  }
})

test('pairs three nearby sides without consuming distant or crossing ink', () => {
  const strokes = [
    ink([p(141, 78), p(213, 178)]),
    ink([p(84, 145), p(220, 145)]),
    ink([p(94, 185), p(211, 181)]),
    ink([p(139, 80), p(93, 183)]),
    circle(32, 32).map(point => p(point.x + 118, point.y + 43)),
  ]
  const result = recognizeSheet(sheet(...strokes))
  assert.deepEqual(result.map(shape => shape.kind), ['line', 'triangle-up', 'circle'])
  assert.deepEqual(result[1].strokeIds, [0, 2, 3])
  assert.equal(result[1].order, 1)
  assert.equal(result[1].completedAt, 3091)
  assert.equal(new Set(result.flatMap(shape => shape.strokeIds)).size, strokes.length)
})

test('groups two arcs and leaves an open pair as separate shapes', () => {
  const first = circle(64, 64, 0, Math.PI - 0.06)
  const second = circle(64, 64, Math.PI, Math.PI - 0.05).reverse()
  assert.deepEqual(recognizeSheet(sheet(first, second)).map(s => s.kind), ['circle'])
  assert.deepEqual(recognizeSheet(sheet([p(10, 10), p(84, 84)], [p(86, 83), p(140, 12)])).map(s => s.kind), ['line', 'line'])
})

test('keeps confusing or incomplete shapes unknown', () => {
  const crescent = circle(63, 42, 0.2, 4.02)
  const roundedScribble = range(117, i => p(150 + Math.sin(i * 0.19) * 70, 150 + Math.sin(i * 0.36 + 0.7) * 50))
  const concaveQuad = ink(closed([p(72, 82), p(212, 89), p(131, 135), p(206, 200)]))
  for (const path of [crescent, roundedScribble, concaveQuad]) {
    const [shape] = recognizeSheet(sheet(path))
    assert.equal(shape.kind, 'unknown')
    assert.deepEqual(shape.strokeIds, [0])
    assert.equal(shape.precision, null)
  }
})

test('scales coordinates uniformly and keeps original points and scores distinct', () => {
  const original = sheet(ink(closed(triangle)), circle(56, 52))
  const baseline = structuredClone(original)
  const results = recognizeSheet(original)
  assert.deepEqual(original, baseline)
  assert.ok(results.some(shape => shape.confidence !== shape.precision))
  for (const factor of [0.6, 2, 3.25]) {
    const scaled: Sheet = {
      width: original.width * factor, height: original.height * factor,
      strokes: original.strokes.map(stroke => ({
        id: stroke.id, points: stroke.points.map(q => ({ ...q, x: q.x * factor, y: q.y * factor })),
      })),
    }
    const next = recognizeSheet(scaled)
    assert.deepEqual(next.map(shape => shape.kind), results.map(shape => shape.kind))
    assert.ok(Math.abs(next[0].size.width - results[0].size.width * factor) < 0.0001)
    assert.ok(Math.abs(next[0].confidence - results[0].confidence) < 0.0001)
  }
})

test('recomputes the former shapes on undo and returns an empty result on clear', () => {
  const data = sheet(ink([triangle[0], triangle[1]]), ink([triangle[1], triangle[2]]), ink([triangle[2], triangle[0]]))
  assert.equal(recognizeSheet(data)[0].kind, 'triangle-up')
  data.strokes.pop()
  assert.deepEqual(recognizeSheet(data).map(s => s.kind), ['line', 'line'])
  data.strokes.length = 0
  assert.deepEqual(recognizeSheet(data), [])
})
