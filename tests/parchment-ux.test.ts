import assert from 'node:assert/strict'
import { test } from 'node:test'
import { palette } from '../src/casting/settings.ts'
import type { BasicMagic } from '../src/magic/generate.ts'
import { peelColors } from '../src/parchment/peel-style.ts'
import { createPaperStack } from '../src/parchment/stack.ts'

test('the reserved paper and backing move to the top in order on each release', () => {
  const stack = createPaperStack(5, () => .5)
  for (let i = 0; i < 12; i++) {
    const { current, next, backing } = stack
    assert.equal(new Set([current, next, backing]).size, 3)
    assert.equal(stack.current, current)
    assert.equal(stack.next, next)
    stack.advance()
    assert.equal(stack.current, next)
    assert.equal(stack.next, backing)
  }
})

test('the peel frame follows successful draft spells only, including fusion and neutral', () => {
  const spell = (element: BasicMagic['element'], success: boolean) =>
    ({ element, combat: { activation: { success } } }) as BasicMagic
  assert.equal(peelColors([]), undefined)
  assert.equal(peelColors([spell('fire', false)]), undefined)
  for (const element of ['neutral', 'lightning', 'earth'] as const) {
    assert.deepEqual(peelColors([spell(element, true)]), { left: palette[element].hue, right: palette[element].hue })
  }
  assert.deepEqual(peelColors([spell('fire', true), spell('earth', false), spell('water', true)]),
    { left: palette.fire.hue, right: palette.water.hue })
})
