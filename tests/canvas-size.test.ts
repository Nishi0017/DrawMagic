import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canvasSize } from '../src/canvas-size.ts'

test('uses CSS dimensions on a standard-density screen', () => {
  assert.deepEqual(canvasSize(360, 320, 1), { width: 360, height: 320, pixelRatio: 1 })
})

test('rounds physical pixels at fractional densities', () => {
  assert.deepEqual(canvasSize(375, 407, 1.5), { width: 563, height: 611, pixelRatio: 1.5 })
})

test('caps resolution on high-density mobile screens', () => {
  assert.deepEqual(canvasSize(390, 422, 3), { width: 780, height: 844, pixelRatio: 2 })
})
