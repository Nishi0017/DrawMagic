import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flightPose, flightTiming, liftSettings, peelPose, projectRow } from '../src/parchment/lift.ts'

test('peeling shrinks gradually and keeps rows in reading order', () => {
  const height = 380
  const resting = peelPose(0, height)
  const raised = peelPose(height, height)
  assert.equal(resting.scale, 1)
  assert.equal(raised.scale, 0.8)
  assert.ok(raised.y < 0)
  let previous = -1
  for (let row = 0; row <= 100; row++) {
    const projected = projectRow(row / 100, raised.bend)
    assert.ok(projected > previous)
    previous = projected
  }
})

test('flight continues from the peel pose and reaches the reference scales', () => {
  const initial = peelPose(140, 380)
  const boundary = -240
  const target = -400
  const poseAt = (ms: number) => flightPose(initial, boundary, target, 415, ms, false)
  assert.deepEqual(poseAt(0), initial)
  let low = 0
  let high: number = liftSettings.travelMs
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2
    if (poseAt(middle).y > boundary) low = middle
    else high = middle
  }
  assert.ok(Math.abs(poseAt(high).scale - 0.55) < 0.000001)
  const arrived = poseAt(liftSettings.travelMs)
  assert.equal(arrived.y, target)
  assert.equal(arrived.scale, 0.35)
  assert.equal(arrived.bend, 0)
  assert.ok(Math.abs(arrived.tilt) < 0.000001)
})

test('the ink brightens during the hold and the sheet fades after it', () => {
  for (const reduced of [false, true]) {
    const { travel, hold, fade } = flightTiming(reduced)
    const initial = peelPose(0, 380)
    const poseAt = (ms: number) => flightPose(initial, -240, -400, 415, ms, reduced)
    assert.equal(poseAt(travel + hold).opacity, 1)
    assert.ok(poseAt(travel + hold).glow > 0)
    assert.equal(poseAt(travel + hold + fade / 2).opacity, 0.5)
    assert.equal(poseAt(travel + hold + fade).opacity, 0)
  }
})
