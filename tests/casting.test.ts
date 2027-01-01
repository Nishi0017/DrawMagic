import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { synchronizeCasts } from '../src/casting/sync.ts'
import { createDuel } from '../src/duel/state.ts'
import { rangeSettings as s } from '../src/casting/settings.ts'
import { flightPoint, makeFlight, shotOrigin, spellOrigin } from '../src/casting/trajectory.ts'
import type { Cast } from '../src/magic/analysis-queue.ts'
import { describeTrajectory } from '../src/magic/trajectory.ts'
import type { Shape } from '../src/recognition/recognize.ts'
import { makeSheet, point as p } from './evaluation-fixtures.ts'

test('accepts independent pending papers once and discards finished or previous-round results', () => {
  const paperA = makeSheet([p(120, 60)]), paperB = makeSheet([p(120, 60)])
  const sync = synchronizeCasts()
  const ready = (id: number, sheet: typeof paperA): Cast => ({ id, sheet: structuredClone(sheet), status: 'ready' })
  sync.send(paperA)
  sync.send(paperB)
  sync.accept(paperB, ready(2, paperB))
  assert.equal(sync.read(paperA), undefined)
  assert.equal(sync.read(paperB)?.id, 2)
  sync.accept(paperA, ready(1, paperA))
  sync.accept(paperA, ready(9, paperA))
  assert.equal(sync.read(paperA)?.id, 1)
  sync.finish(paperA)
  sync.accept(paperA, ready(1, paperA))
  assert.equal(sync.read(paperA), undefined)
  sync.reset()
  sync.accept(paperB, ready(2, paperB))
  assert.equal(sync.read(paperB), undefined)
  const rematch = structuredClone(paperB)
  sync.send(rematch)
  sync.accept(rematch, ready(1, rematch))
  assert.equal(sync.read(rematch)?.id, 1)
})

test('settlement invalidates an air-drawn paper across a rematch', () => {
  const sync = synchronizeCasts()
  const duel = createDuel(state => {
    if (state.phase !== 'fighting') sync.reset()
  })
  const paper = makeSheet([p(120, 60)])
  const ready: Cast = { id: 1, sheet: paper, status: 'ready' }
  duel.start(0)
  const previousRound = duel.state.round
  sync.send(paper)
  sync.accept(paper, ready)
  duel.hit(previousRound, [{ target: 'cpu', damage: 300 }], 250)
  assert.equal(duel.state.phase, 'victory')
  assert.equal(sync.read(paper), undefined)
  duel.prepare()
  duel.start(0)
  sync.accept(paper, ready)
  assert.equal(sync.read(paper), undefined)
  assert.equal(duel.cast(previousRound), false)
  assert.equal(duel.state.casts, 0)
})

const mark = { center: p(100, 100), size: { width: 100, height: 100 } } as Shape
const start = new Vector3(0, 1.54, 4)
const target = new Vector3(s.target.x, s.target.y, s.target.z)

test('aims every route at the same target while preserving the direction and clearing the floor', () => {
  for (const [dx, dy] of [[0,-1],[0,1],[-1,0],[1,0],[-1,-1],[1,1]]) {
    const path = describeTrajectory(mark, [p(100,100), p(100 + dx * 220,100 + dy * 220)], 'axis')
    const curve = makeFlight(start, target, path, null, 0.24)
    const middle = flightPoint(curve, 0.52, 0.24)
    if (dx) assert.equal(Math.sign(middle.x), Math.sign(dx))
    if (dy) assert.equal(Math.sign(middle.y - 1.54), -Math.sign(dy))
    assert.deepEqual(flightPoint(curve, 0, 0.24).toArray(), start.toArray())
    assert.ok(flightPoint(curve, 1, 0.24).distanceTo(target) < 1e-8)
    for (let i = 0; i <= 48; i++) assert.ok(flightPoint(curve, i / 48, 0.24).y >= s.floorClearance + 0.24)
  }
})

test('line length increases deviation and homing bends back to the target', () => {
  const short = describeTrajectory(mark, [p(100,100),p(160,100)], 'short')
  const long = describeTrajectory(mark, [p(100,100),p(320,100)], 'long')
  const curved = describeTrajectory(mark, [p(100,100),p(160,150),p(220,125),p(320,100)], 'curve')
  const a = flightPoint(makeFlight(start,target,short,null,.15),.55,.15)
  const b = flightPoint(makeFlight(start,target,long,null,.15),.55,.15)
  const homing = makeFlight(start,target,long,curved,.15)
  assert.ok(b.x > a.x + .8)
  assert.ok(Math.abs(flightPoint(homing,.55,.15).y - b.y) > 0.1)
  assert.ok(flightPoint(homing, 1, .15).distanceTo(target) < 1e-8)
})

test('transfers row, circular and asymmetric shot placements with paper y inverted', () => {
  for (const count of [3,5,12]) {
    const row = Array.from({length: count}, (_,i) => shotOrigin(start,p(i / count - .5,.2),1.2,.11))
    assert.equal(row.length, count)
    assert.ok(row.every((point,i) => point.y === row[0].y && (!i || point.x > row[i - 1].x)))
    const circle = Array.from({length: count}, (_,i) => shotOrigin(start,p(.45*Math.cos(i*2*Math.PI/count),.45*Math.sin(i*2*Math.PI/count)),1.2,.11))
    assert.ok(circle.every(point => Math.abs(point.distanceTo(start) - circle[0].distanceTo(start)) < .00001))
  }
  const offset = shotOrigin(start,p(-.32,.63),.86,.22)
  assert.ok(offset.x < start.x && offset.y < start.y)
  assert.ok(Math.abs(offset.y - start.y) > Math.abs(offset.x - start.x))
})

test('keeps independent spell layout separate from local satellite offsets in 3D', () => {
  const center = new Vector3(1, 2, 3)
  const left = spellOrigin(center, p(-.3, .2), 1.2, .6)
  const right = spellOrigin(center, p(.3, -.2), 1.2, .6)
  assert.ok(left.x < center.x && center.x < right.x)
  assert.ok(left.y < center.y && center.y < right.y)
  assert.equal(left.z, right.z)
  assert.deepEqual(shotOrigin(left, p(0, 0), 1.2, .18), left)
  assert.ok(shotOrigin(left, p(.25, 0), 1.2, .18).x < right.x)
})
