import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barrierEffects, barrierOutline, damageTier, localImpact, traceCracks, visualRandom } from '../src/casting/barrier-effects-model.ts'
import { createSheetAnalyzer } from '../src/recognition/analyze.ts'

test('barrier decoration uses the recognized four corners and traces the handwritten outline in local space', () => {
  const angle = .24
  const transform = (x: number, y: number) => ({
    x: 158 + x * Math.cos(angle) - y * Math.sin(angle),
    y: 130 + x * Math.sin(angle) + y * Math.cos(angle),
  })
  const corners = [[-72,-46], [72,-46], [66,46], [-68,46]]
  const points = corners.flatMap(([x, y], i) => Array.from({ length: 16 }, (_, j) => {
    const [a, b] = corners[(i + 1) % 4]
    return { ...transform(x + (a - x) * j / 16, y + (b - y) * j / 16 + Math.sin(j * .6)), time: i * 160 + j * 10 }
  }))
  points.push({ ...points[0], time: 650 })
  const result = createSheetAnalyzer()({ revision: 1, sheet: { width: 350, height: 270, strokes: [{ id: 0, points }] } })
  const spell = result.magic.spells[0]
  assert.equal(spell.combat.delivery, 'barrier')
  const outline = barrierOutline(spell, result.shapes)
  assert.equal(outline.corners.length, 4)
  assert.ok(outline.path.length > 20)
  assert.ok(outline.path.every(({ x, y }) => Math.abs(x) <= .5 && Math.abs(y) <= .5))
  assert.ok(outline.corners.some(p => Math.abs(p.x) < .49), 'the skewed corner is retained')
})

test('moving and rotated shield faces recover the same local hit from the world point', () => {
  for (const angle of [0, .65, 2.4]) {
    const face = { x: 3.1, y: 1.4, z: -5.6, angle }
    const width = 2.4, height = 1.6, x = .41, y = -.28
    const point = { x: face.x + Math.cos(angle) * width * x, y: face.y + height * y,
      z: face.z - Math.sin(angle) * width * x }
    const result = localImpact(point, face, width, height)
    assert.ok(Math.abs(result.x - x) < 1e-9 && Math.abs(result.y - y) < 1e-9)
  }
})

test('damage bands are inclusive at quarter marks and cracks persist and cap as hits are added', () => {
  assert.deepEqual([1, .76, .75, .51, .50, .26, .25, .01].map(damageTier), [0, 0, 1, 1, 2, 2, 3, 3])
  const data = new Float32Array(barrierEffects.cracks * 6)
  const repeat = new Float32Array(data.length)
  const rng = visualRandom(77)
  const start = { x: .15, y: -.22 }, angle = rng() * 6
  const count = traceCracks(data, 0, start, 1, angle)
  assert.equal(count, traceCracks(repeat, 0, start, 1, visualRandom(77)() * 6))
  assert.deepEqual(data, repeat)
  assert.ok(Math.abs(data[0] - start.x) < 1e-6 && Math.abs(data[1] - start.y) < 1e-6)
  const old = data.slice(0, count * 6)
  let total = traceCracks(data, count, { x: -.46, y: .44 }, 2, rng() * 6)
  assert.ok(total > count)
  for (let i = 0; i < 32; i++) total = traceCracks(data, total, start, 3, rng() * 6)
  assert.equal(total, barrierEffects.cracks)
  assert.deepEqual(data.slice(0, count * 6), old)
  assert.ok(data.every((n, i) => i % 3 === 2 || Math.abs(n) <= .5))
})
