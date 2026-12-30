import assert from 'node:assert/strict'
import { test } from 'node:test'
import { elementForKind } from '../src/magic/definitions.ts'
import { evaluateMagicCircle } from '../src/evaluation/evaluate.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import { mix, type Point } from '../src/recognition/geometry.ts'
import { createRelationAnalyzer } from '../src/relations/analyze.ts'
import { droplet, edges, examples, makeSheet, point as p, ring, single, wave } from './evaluation-fixtures.ts'

const fire = [p(150, 60), p(212, 169), p(87, 165)]
const earth = [p(150, 60), p(210, 115), p(149, 169), p(89, 113)]
const closed = (vertices: Point[], wobble = 0) => single(edges(vertices, wobble))

function round(vertices: Point[], fraction: number, bow = 0) {
  const result = vertices.flatMap((vertex, i) => {
    const a = mix(vertex, vertices.at(i - 1)!, fraction)
    const b = mix(vertex, vertices[(i + 1) % vertices.length], fraction)
    const c = mix(vertices[(i + 1) % vertices.length], vertex, fraction)
    return [
      ...Array.from({ length: 13 }, (_, j) => {
        const t = j / 12
        return mix(mix(a, vertex, t), mix(vertex, b, t), t)
      }),
      ...Array.from({ length: 15 }, (_, j) => {
        const t = (j + 1) / 16
        const point = mix(b, c, t)
        return p(point.x + bow * Math.sin(Math.PI * t) * (i % 2 ? 1 : -1), point.y)
      }),
    ]
  })
  return [...result, result[0]]
}

function transform(path: Point[], angle: number, xScale = 1, yScale = xScale, jitter = 0) {
  const cos = Math.cos(angle), sin = Math.sin(angle)
  return path.map((p0, i) => {
    const x = (p0.x - 150) * xScale, y = (p0.y - 110) * yScale
    return p(150 + x * cos - y * sin + jitter * Math.sin(i * 1.17), 110 + x * sin + y * cos + jitter * Math.cos(i * .89))
  })
}

function rotateStart(path: Point[], offset: number, gap = 0) {
  const loop = path.slice(0, -1)
  const shifted = [...loop.slice(offset), ...loop.slice(0, offset)]
  return gap ? shifted.slice(0, -gap) : [...shifted, shifted[0]]
}

test('recognizes four elemental marks across rounded corners, distortions, gaps, scale, and stroke order', t => {
  const down = droplet(150, 115, 95, 112)
  const wind = wave(95, 116, 116, 13)
  const cases: Record<string, Point[][][]> = {
    fire: [
      [closed(fire)], [round(fire, .23, 5)], [transform(round(fire, .15, 4), .24, 1.2, .66, 1)],
      [transform(closed(fire, 4), -.17, .56, 1.45)], [rotateStart(round(fire, .15, 5), 40, 8).reverse()],
      edges(fire, 4).map((side, i) => i === 1 ? side.slice(1, -2).reverse() : side.slice(1, -1)).reverse(),
      [[...closed(fire, 2), p(154, 65), p(158, 72)]],
    ],
    water: [
      [down], [rotateStart(down, 32).reverse()], [rotateStart(down, 34, 5)],
      [transform(droplet(150, 115, 93, 112, .08), .28, 1.12, .93, .55)],
      [transform(down, -.24, .48)], [transform(round(down.filter((_, i) => i % 5 === 0 && i < 80), .28), -.16, 1.1)],
      [transform(droplet(150, 115, 100, 112, -.07), -.27, .95, 1.2).reverse()],
    ],
    wind: [
      [wind], [[...wind].reverse()], [transform(wind, .28, .72, .57, .35)],
      [wave(85, 115, 120, 8, 1)], [wave(80, 115, 140, 25, 1)], [wave(80, 115, 140, 14, 1.2)],
      [wind.map((point, i) => p(point.x, 116 + (point.y - 116) * (.55 + .8 * i / 64)))],
    ],
    earth: [
      [closed(earth)], [round(earth, .25, 4)], [transform(round(earth, .18, 3), -.17, .56, 1.3, .6)],
      [transform(closed(earth, 3), .16, 1.3, .55)], [rotateStart(round(earth, .19, 3), 49, 6).reverse()],
      [closed([p(147, 61), p(212, 106), p(159, 174), p(91, 122)], 5)], edges(earth, 3).reverse(),
    ],
  }
  const failures: string[] = []
  for (const [element, inputs] of Object.entries(cases)) {
    let successes = 0
    for (const [index, paths] of inputs.entries()) {
      const sheet = makeSheet(...paths)
      const before = JSON.stringify(sheet)
      const shapes = recognizeSheet(sheet)
      if (shapes.length === 1 && elementForKind(shapes[0].kind) === element) successes++
      else failures.push(`${element} ${index + 1}: ${shapes.map(shape => shape.kind).join(', ')}`)
      assert.equal(JSON.stringify(sheet), before)
    }
    t.diagnostic(`${element}: ${successes} successes, ${inputs.length - successes} failures`)
  }
  assert.deepEqual(failures, [])
})

test('nearby controls remain circles, quadrilaterals, neutral curves or unknowns', t => {
  const controls = [
    [ring(150, 115, 55), 'circle'],
    [ring(150, 115, 55, 4, .68), 'ellipse'],
    [closed([p(91, 77), p(209, 74), p(216, 153), p(87, 155)], 2), 'quadrilateral'],
    [transform(round([p(91, 72), p(208, 72), p(208, 158), p(91, 158)], .19), .18), 'quadrilateral'],
    [closed(fire.map(point => p(point.x, 230 - point.y))), 'triangle-down'],
    [[p(80, 120), p(129, 119), p(187, 122), p(213, 122)], 'line'],
    [wave(80, 115, 140, 25, .5), 'unknown'],
    [examples['smooth-unknown'].strokes[0].points, 'unknown'],
    [examples.scribble.strokes[0].points, 'unknown'],
  ] as const
  const actual = controls.map(([path]) => recognizeSheet(makeSheet([...path]))[0].kind)
  t.diagnostic(`${actual.filter(kind => elementForKind(kind)).length}/${controls.length} false elemental marks`)
  assert.deepEqual(actual, controls.map(([, kind]) => kind))
})

test('grades water outline closure independently of recognizing it', () => {
  const closed = droplet(150, 115, 96, 110)
  function score(path: Point[]) {
    const sheet = makeSheet(path)
    const shapes = recognizeSheet(sheet)
    const structure = createRelationAnalyzer()(sheet, shapes)
    assert.equal(shapes[0].kind, 'droplet')
    return evaluateMagicCircle(sheet, shapes, structure).shapes[0]
  }
  const clean = score(closed)
  const open = score(rotateStart(closed, 23, 4))
  assert.ok(clean.metrics.idealFit! > 0)
  assert.ok(open.metrics.closure! < clean.metrics.closure!)
  assert.ok(open.accuracy < clean.accuracy)
})
