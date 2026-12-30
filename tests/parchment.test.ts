import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canReleaseSheet, clipToSheet, fitSheet, isOnSheet, peelThreshold } from '../src/parchment/sheet.ts'

const blank = { width: 300, height: 240, strokes: [] }
const inked = { ...blank, strokes: [{ id: 0, points: [{ x: 20, y: 20, time: 0 }] }] }

test('releases an inked sheet only at or above the current threshold', () => {
  const threshold = peelThreshold(240)
  assert.equal(canReleaseSheet(inked, threshold, 240, false), true)
  assert.equal(canReleaseSheet(inked, threshold - 1, 240, false), false)
  assert.equal(canReleaseSheet(inked, -180, 240, false), false)
  assert.equal(canReleaseSheet(inked, 200, 240, true), false)
  assert.equal(canReleaseSheet(blank, 200, 240, false), false)
})

test('retains the original aspect ratio across viewport changes', () => {
  assert.deepEqual(fitSheet(blank, { width: 360, height: 420 }), { scale: 1.2, x: 0, y: 66 })
})

test('an outgoing stroke stops at the first edge with interpolated time', () => {
  const from = { x: 280, y: 30, time: 20 }
  const to = { x: 320, y: -10, time: 40 }
  assert.equal(isOnSheet(to, blank), false)
  const clipped = clipToSheet(from, to, blank)
  assert.deepEqual(clipped, { x: 300, y: 10, time: 30 })
  assert.equal(isOnSheet(clipped, blank), true)
})
