import assert from 'node:assert/strict'
import { test } from 'node:test'
import { castingTiming, castTime, createCastTimeline } from '../src/casting/timing.ts'

test('cast duration is continuous and clamped to 400–900 ms', () => {
  assert.deepEqual([-1, 0, 20, 50, 100, 101].map(castTime), [400, 400, 500, 650, 900, 900])
  for (const complexity of [0, 20, 100]) {
    const cast = createCastTimeline(0)
    const result = { complexity, success: true }
    const dissolveEnd = 330 + complexity
    assert.equal(cast.step(249, result).phase, 'travel')
    assert.equal(cast.step(250, result).phase, 'dissolve')
    assert.equal(cast.step(dissolveEnd - 1, result).phase, 'dissolve')
    assert.equal(cast.step(dissolveEnd, result).phase, 'ink')
    assert.equal(cast.step(castTime(complexity) - 1, result).phase, 'ink')
    assert.equal(cast.step(castTime(complexity), result).phase, 'ready')
    cast.finish()
    assert.equal(cast.step(castTime(complexity) + 1, result).phase, 'done')
  }
})

test('late analysis holds separate ink and never restarts paper dissolution', () => {
  const first = createCastTimeline(0)
  const second = createCastTimeline(160)
  const result = { complexity: 100, success: true }
  assert.equal(first.step(320).phase, 'dissolve')
  assert.equal(first.step(331).phase, 'ink')
  assert.equal(first.step(700).phase, 'ink')
  assert.equal(second.step(700, result).phase, 'dissolve')
  assert.equal(second.step(717, result).phase, 'ink')
  assert.equal(first.step(920, result).phase, 'ink')
  assert.equal(first.step(980, result).phase, 'ready')
  first.finish()
  assert.equal(second.step(1010, result).phase, 'ink')
  assert.equal(first.step(1060, result).phase, 'done')
  assert.equal(second.step(1060, result).phase, 'ready')
})

test('an animation stall still shows dissolving edges and an ink window before shooting', () => {
  const cast = createCastTimeline(0)
  const result = { complexity: 0, success: true }
  assert.equal(cast.step(250, result).progress, 0)
  assert.deepEqual(cast.step(580, result), { phase: 'dissolve', progress: castingTiming.fallbackDissolve })
  assert.equal(cast.step(640, result).phase, 'ink')
  assert.equal(cast.step(699, result).phase, 'ink')
  assert.equal(cast.step(700, result).phase, 'ready')
})

test('failed analysis and timeout never enter the launch phase', () => {
  const failed = createCastTimeline(0)
  const timedOut = createCastTimeline(0)
  failed.step(315, { complexity: 0, success: false })
  failed.step(333, { complexity: 0, success: false })
  timedOut.step(315)
  timedOut.step(333)
  assert.equal(failed.step(400, { complexity: 0, success: false }).phase, 'failed')
  assert.equal(timedOut.step(castingTiming.analysisTimeout - 1).phase, 'ink')
  assert.equal(timedOut.step(castingTiming.analysisTimeout).phase, 'failed')
  timedOut.finish()
  assert.equal(timedOut.step(3400, { complexity: 20, success: true }).phase, 'done')
})
