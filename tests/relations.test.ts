import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Sheet } from '../src/parchment/sheet.ts'
import { recognizeSheet } from '../src/recognition/recognize.ts'
import type { Point } from '../src/recognition/geometry.ts'
import { createRelationAnalyzer, relativePlacement } from '../src/relations/analyze.ts'

const p = (x: number, y: number): Point => ({ x, y })
const range = (n: number, map: (i: number) => Point) => Array.from({ length: n }, (_, i) => map(i))
const circle = (x: number, y: number, radius: number, noise = 0.8) => range(97, i => {
  const t = i * Math.PI / 48
  const r = radius + Math.sin(t * 7) * noise + Math.cos(t * 11) * noise * 0.3
  return p(x + Math.cos(t) * r, y + Math.sin(t) * r)
})
const triangle = (x: number, y: number, radius: number, down = false) => {
  const vertices = range(3, i => {
    const t = i * 2 * Math.PI / 3 + (down ? 1 : -1) * Math.PI / 2
    return p(x + Math.cos(t) * radius, y + Math.sin(t) * radius)
  })
  return [...vertices.flatMap((a, j) => range(16, i => {
    const t = i / 16, b = vertices[(j + 1) % 3], noise = Math.sin(Math.PI * t) * Math.sin(i * 2) * 0.6
    return p(a.x + (b.x - a.x) * t + noise, a.y + (b.y - a.y) * t - noise)
  })), vertices[0]]
}
const sheet = (...paths: Point[][]): Sheet => ({
  width: 400, height: 330,
  strokes: paths.map((points, id) => ({ id, points: points.map((point, i) => ({ ...point, time: 1000 * id + i })) })),
})
const analyze = (data: Sheet) => createRelationAnalyzer()(data, recognizeSheet(data))
const id = (index: number) => `shape-${index}`

test('contains triangles inside circles and circles inside triangles', () => {
  for (const [outer, inner] of [
    [circle(160, 145, 109), triangle(163, 149, 67)],
    [triangle(160, 145, 112), circle(160, 145, 42)],
  ]) {
    const report = analyze(sheet(inner, outer))
    assert.deepEqual(report.hierarchy.roots, [id(1)])
    const [child] = report.hierarchy.nodes
    assert.equal(child.parentId, id(1))
    assert.equal(child.depth, 2)
    assert.equal(report.relations[0].contains, id(1))
    assert.deepEqual(report.relations[0].intersections, [])
  }
})

test('rejects containment in the corner of a bounding box and detects true crossing', () => {
  const report = analyze(sheet(triangle(145, 145, 110), circle(221, 136, 13)))
  assert.equal(report.hierarchy.roots.length, 2)
  const star = analyze(sheet(triangle(170, 150, 100), triangle(170, 150, 100, true)))
  assert.equal(star.hierarchy.roots.length, 2)
  assert.equal(star.relations[0].intersections.length, 6)
  assert.equal(star.relations[0].overlap, 'partial')
})

test('handles double and triple concentric outlines and folds deeper nodes into layer three', () => {
  const concentric = [133, 109, 80, 53, 24].map(radius => circle(164, 150, radius))
  for (const count of [2, 3, 5]) {
    const report = analyze(sheet(...concentric.slice(0, count)))
    assert.equal(report.relations.filter(pair => pair.concentric).length, count * (count - 1) / 2)
    assert.deepEqual(report.hierarchy.roots, [id(0)])
    for (const [i, node] of report.hierarchy.nodes.entries()) {
      assert.equal(node.rawDepth, i + 1)
      assert.equal(node.rawParentId, i ? id(i - 1) : null)
      assert.equal(node.depth, Math.min(i + 1, 3))
      assert.equal(node.parentId, i ? id(Math.min(i - 1, 1)) : null)
      assert.equal(node.foldedInto, i >= 3 ? id(2) : null)
    }
  }
})

test('distinguishes partial overlap, contact, and traced duplicates despite small pen deviations', () => {
  const a = circle(94, 140, 52)
  const overlapping = analyze(sheet(a, circle(163, 140, 53, 1.1))).relations[0]
  assert.equal(overlapping.overlap, 'partial')
  assert.equal(overlapping.intersections.length, 2)
  const touching = analyze(sheet(a, circle(198, 140, 52, 0.7))).relations[0]
  assert.equal(touching.overlap, null)
  assert.equal(touching.intersections.length, 0)
  assert.ok(touching.contacts.length >= 1)
  assert.ok(touching.contacts.every(point => Math.abs(point.x - 146) < 6))
  const duplicate = analyze(sheet(a, circle(94.5, 139.7, 52.5, 0.9).reverse())).relations[0]
  assert.equal(duplicate.overlap, 'coincident')
  assert.equal(duplicate.contains, undefined)
})

test('keeps distinct containment trees and exposes relative metrics even for distant shapes', () => {
  const data = sheet(circle(82, 89, 64), triangle(82, 89, 31), circle(296, 235, 66), circle(296, 235, 29))
  const report = analyze(data)
  assert.deepEqual(report.hierarchy.roots, [id(0), id(2)])
  assert.equal(report.hierarchy.nodes[3].parentId, id(2))
  assert.equal(report.stats.candidatePairs, 2)
  const shapes = recognizeSheet(data)
  const position = relativePlacement(shapes[0], shapes[2], data)
  assert.ok(position.dx > 200 && position.dy > 140)
  assert.ok(position.distance > 245 && position.paperDistance > 0.75)
  assert.ok(position.angle! > 0.5 && position.angle! < 0.65 && position.sizeRatio! > 1)
})

test('groups straight and curved connectors once and ignores stroke direction', () => {
  const a = circle(80, 145, 36), b = circle(286, 145, 39)
  const line = [p(116, 145), p(248, 145)]
  const curve = range(33, i => {
    const t = i / 32
    return p(112 + 141 * t, 128 - 49 * Math.sin(Math.PI * t))
  })
  const forward = analyze(sheet(a, b, line, curve))
  const backward = analyze(sheet([...a].reverse(), [...b].reverse(), [...line].reverse(), [...curve].reverse()))
  const [edge] = forward.connections.edges
  assert.equal(edge.multiplicity, 'multiple')
  assert.deepEqual(edge.endpoints, [id(0), id(1)])
  assert.deepEqual(edge.lines.map(line => line.kind), ['straight', 'curve'])
  assert.deepEqual(edge.lines.map(line => line.strokeIds), [[2], [3]])
  assert.deepEqual(forward.connections, backward.connections)
  assert.deepEqual(forward.connections.nodeIds, [id(0), id(1)])
  assert.deepEqual(forward.hierarchy.nodes.map(node => node.id), [id(0), id(1)])
  assert.equal(analyze(sheet(a, b, curve)).connections.edges[0].multiplicity, 'single')
})

test('rejects pass-through, near misses, and a third shape blocking a bridge', () => {
  const a = circle(80, 145, 36), b = circle(286, 145, 39)
  const pass = analyze(sheet(a, b, [p(10, 145), p(370, 145)]))
  assert.equal(pass.connections.edges.length, 0)
  assert.equal(pass.relations.filter(relation => relation.intersections.length === 2).length, 2)
  const miss = analyze(sheet(a, b, [p(127, 145), p(235, 145)]))
  assert.equal(miss.connections.edges.length, 0)
  assert.equal(miss.relations.length, 0)
  const blocked = analyze(sheet(a, b, circle(184, 145, 20), [p(116, 145), p(247, 145)]))
  assert.equal(blocked.connections.edges.length, 0)
})

test('preserves first-pen and completion order for interleaved multi-stroke shapes', () => {
  const a = p(150, 63), b = p(219, 180), c = p(93, 183)
  const data = sheet([a,b], circle(316, 240, 30), [b,c], [c,a])
  const report = analyze(data)
  assert.deepEqual(report.order.started, [id(0), id(1)])
  assert.deepEqual(report.order.completed, [id(1), id(0)])
  assert.deepEqual(report.order.strokeIds, [0, 1, 2, 3])
  const reordered = analyze(sheet(data.strokes[1].points, [a,b], [b,c], [c,a]))
  assert.deepEqual(reordered.order.started, reordered.order.completed)
})

test('reuses unchanged pairs and updates on undo, clear, redraw, and uniform resize', () => {
  const engine = createRelationAnalyzer()
  const data = sheet(circle(170, 142, 91), triangle(168, 142, 63), circle(310, 218, 26))
  const run = (value: Sheet) => engine(value, recognizeSheet(value))
  const initial = run(data)
  assert.equal(initial.relations[0].contains, id(0))
  data.strokes.pop()
  assert.equal(run(data).stats.reusedPairs, 1)
  data.strokes.length = 0
  assert.deepEqual(run(data).hierarchy.nodes, [])
  const redrawn = sheet(circle(99, 155, 44), circle(175, 155, 43))
  const overlap = run(redrawn)
  assert.equal(overlap.relations[0].overlap, 'partial')
  const enlarged: Sheet = {
    width: redrawn.width * 2, height: redrawn.height * 2,
    strokes: redrawn.strokes.map(stroke => ({
      id: stroke.id, points: stroke.points.map(point => ({ ...point, x: point.x * 2, y: point.y * 2 })),
    })),
  }
  const next = run(enlarged)
  assert.equal(next.stats.reusedPairs, 0)
  assert.equal(next.relations[0].overlap, overlap.relations[0].overlap)
  assert.equal(next.relations[0].intersections.length, overlap.relations[0].intersections.length)
  assert.ok(Math.abs(next.relations[0].placement.paperDistance - overlap.relations[0].placement.paperDistance) < 0.000001)
})

test('limits narrow-phase work to nearby candidates as the sheet grows', () => {
  const paths = range(144, i => p(45 + (i % 12) * 65, 45 + Math.floor(i / 12) * 65))
    .map(center => circle(center.x, center.y, 22, 0.35))
  const data = { ...sheet(...paths), width: 820, height: 820 }
  const result = analyze(data)
  assert.equal(result.hierarchy.roots.length, 144)
  assert.equal(result.stats.candidatePairs, 0)
})

test('distinguishes shared ink, crossings, and pen-tip contact between open strokes', () => {
  const a = [p(40, 90), p(180, 90)]
  const shared = analyze(sheet(a, [p(90, 91), p(220, 91)])).relations[0]
  assert.equal(shared.overlap, 'partial')
  const cross = analyze(sheet(a, [p(90, 33), p(90, 150)])).relations[0]
  assert.deepEqual(cross.intersections, [p(90, 90)])
  const contact = analyze(sheet(a, [p(90, 33), p(90, 90)])).relations[0]
  assert.equal(contact.intersections.length, 0)
  assert.deepEqual(contact.contacts, [p(90, 90)])
  const vertex = analyze(sheet(a, [p(70, 50), p(90, 90), p(120, 42)])).relations[0]
  assert.equal(vertex.intersections.length, 0)
  assert.ok(vertex.contacts.some(point => Math.abs(point.x - 90) < 1))
})
