import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { flightPoint, makeFlight } from '../src/casting/trajectory.ts'
import { absorbDamage, barrierDimensions, barrierIntersection, barrierMultiplier, barrierPose, createBarriers, createGuardedContact, spellAffinity } from '../src/duel/barrier.ts'
import { createDuelClock } from '../src/duel/clock.ts'
import { createCpuGuard } from '../src/duel/cpu-guard.ts'
import { cpuGuardRecipes, cpuSheet } from '../src/duel/cpu-recipes.ts'
import { createDuel } from '../src/duel/state.ts'
import { createAim, type HitTarget } from '../src/duel/collision.ts'
import { createDuelPositions, type DuelPose } from '../src/duel/movement.ts'
import { calculateCombat, hitStun } from '../src/magic/combat.ts'
import type { BaseElement, Element } from '../src/magic/definitions.ts'
import type { BasicMagic } from '../src/magic/generate.ts'
import { createSheetAnalyzer } from '../src/recognition/analyze.ts'

const analyze = createSheetAnalyzer()
const eq = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)
const p = (x: number, y: number, z: number) => ({ x, y, z })
const pose: DuelPose = { angle: 0, cpu: p(0, 0, -5), player: p(0, 1.52, 5.34) }
const target: HitTarget = { id: 'cpu', spheres: [{ ...p(0, 1.18, -5), radius: .4 }] }
const a = p(0, 1.18, 5), b = p(0, 1.18, -6)
const frame = (time = 1) => ({ time: () => time, pose: () => pose })
const fixture = (element: Element, form: BasicMagic['form'], durability?: number, power = 60): BasicMagic => {
  const [initial] = calculateCombat([{ element, form, accuracy: 50, complexity: 0, normalizedSpan: .37 }], true).stats
  return { id: 'fixture', name: element, element, form, shapeIds: [], usedStrokeIds: [], borders: [],
    accuracy: 50, complexity: 0, reason: { rule: 'neutral-shape', markId: '' },
    combat: { ...initial, barrierDurability: durability ?? initial.barrierDurability, perShotPower: power } }
}

test('affinities use the full matrix, the fusion average, the main contained element and evolved bases', () => {
  const base: BaseElement[] = ['fire', 'wind', 'earth', 'water']
  for (const [i, element] of base.entries()) for (const [j, other] of base.entries()) {
    assert.equal(barrierMultiplier([element], [other]), [.75, .5, 1, 2][(j - i + 4) % 4])
  }
  for (const element of base) {
    assert.equal(barrierMultiplier(['neutral'], [element]), 1)
    assert.equal(barrierMultiplier([element], ['neutral']), 1)
  }
  const steam = { ...fixture('steam', 'barrier'), fusion: {
    result: 'fusion', sourceElements: ['fire', 'water'], primary: null, secondary: null, fusedElement: 'steam',
    shapeIds: [], commonBorderIds: [], evidence: [], independentReason: null,
  } } satisfies BasicMagic
  const ice = { ...steam, element: 'ice', fusion: { ...steam.fusion, sourceElements: ['water', 'wind'] } } satisfies BasicMagic
  eq(barrierMultiplier(spellAffinity(steam), spellAffinity(ice)), (2 + .5 + .75 + 1) / 4)
  const contained: BasicMagic = { ...steam, fusion: { ...steam.fusion, result: 'containment', primary: 'water' } }
  assert.deepEqual(spellAffinity(contained), ['water'])
  assert.deepEqual(spellAffinity(fixture('inferno', 'barrier')), ['fire'])
  assert.deepEqual(spellAffinity(fixture('tempest', 'projectile')), ['wind'])
})

test('40 durability against 60 damage produces the expected overflow and never amplifies a hit', () => {
  for (const [ratio, left, damage] of [[.5, 10, 0], [.75, 0, 60 - 40 / .75], [1, 0, 20], [2, 0, 40]]) {
    const actual = absorbDamage(60, 40, ratio)
    eq(actual.remaining, left)
    eq(actual.damage, damage)
    assert.ok(actual.damage <= 60)
    eq(actual.damage + actual.blocked, 60)
  }
  const tiny = absorbDamage(.3, .1, .75)
  assert.equal(tiny.remaining, 0)
  assert.equal(absorbDamage(60, 100, .5, true).damage, 18)
})

test('recognized dimensions and combat modifiers set size, durability cap and a fixed five-game-second lifetime', () => {
  const box = (width: number, height: number, angle = 0) => {
    const corners = [[-width/2,-height/2], [width/2,-height/2], [width/2,height/2], [-width/2,height/2]]
    const points = corners.flatMap(([x,y], i) => Array.from({length: 16}, (_, n) => {
      const [a,b] = corners[(i + 1) % 4], dx = x + (a-x)*n/16, dy = y+(b-y)*n/16
      return { x: 180 + Math.cos(angle)*dx - Math.sin(angle)*dy, y: 150 + Math.sin(angle)*dx + Math.cos(angle)*dy, time: (i*16+n)*12 }
    }))
    points.push({ ...points[0], time: 800 })
    return analyze({ revision: 1, sheet: { width: 360, height: 300, strokes: [{ id: 0, points }] } }).magic.spells[0]
  }
  const small = box(72, 48), large = box(180, 120, .32)
  assert.equal(small.combat.delivery, 'barrier')
  assert.equal(large.combat.durationSeconds, 5)
  assert.ok(large.combat.barrierDurability! > small.combat.barrierDurability!)
  const recognizedRatio = large.barrierShape!.width / large.barrierShape!.height
  assert.ok(Math.abs(recognizedRatio - 1.5) < .04)
  const world = barrierDimensions(large.barrierShape)
  eq(world.width / world.height, recognizedRatio)
  const standard = calculateCombat([{ element: 'neutral', form: 'barrier', accuracy: 50, complexity: 0, normalizedSpan: .37 }], true).stats[0]
  eq(standard.barrierDurability!, 60)
  const [evolved] = calculateCombat([{ element: 'inferno', form: 'barrier', accuracy: 100, complexity: 100,
    normalizedSpan: .9, behavior: { delivery: 'barrier', effects: [], aids: [],
      trajectory: null, homingTrajectory: null, shots: [], shotLimit: 12, omittedShotCount: 0,
      outer: { circleLayers: 3, bonuses: ['durability'], greatMagicCandidate: true, shapeIds: [] }, applications: [] },
  }], true).stats
  eq(evolved.barrierDurability!, 180)
  eq(evolved.durationSeconds, 5)
})

test('barriers coexist per owner, replace without extending the old one and expire in game time during drawing slow', () => {
  const walls = createBarriers(), plain = fixture('neutral', 'barrier', 60)
  walls.deploy('cpu', plain, 0)
  walls.deploy('player', plain, 0)
  assert.ok(walls.get('cpu', 4.999) && walls.get('player', 4.999))
  const original = walls.get('cpu', 3)!
  walls.deploy('cpu', plain, 4)
  assert.notEqual(original, walls.get('cpu', 4))
  assert.equal(original.expires, 5)
  assert.equal(walls.get('player', 5), undefined)
  assert.equal(walls.get('cpu', 9), undefined)
  const clock = createDuelClock()
  walls.clear()
  walls.deploy('cpu', plain, 0)
  clock.inkStart(0, 0, 0)
  for (let ms = 100; ms <= 6000; ms += 100) clock.inkMove(ms, ms, 0)
  clock.tick(6000)
  assert.ok(walls.get('cpu', clock.seconds))
  clock.release(6000)
  clock.tick(8250)
  eq(clock.seconds, 5)
  assert.equal(walls.get('cpu', clock.seconds + 1e-9), undefined)
  walls.clear()
  assert.equal(walls.get('cpu', 1), undefined)
})

test('barrier contact consumes distinct bolts in sequence and passes only valid HP damage and stagger', () => {
  const walls = createBarriers()
  const seen: number[] = []
  walls.deploy('cpu', fixture('fire', 'barrier', 40), 0)
  const body = createDuel(() => {})
  body.start(0)
  for (let i = 0; i < 3; i++) {
    const hit = createGuardedContact(walls, 'player', fixture('wind', 'projectile'), false, 0, guard => seen.push(guard.blocked))
    const effects = hit.sweep(a,b,.13,[target],{},frame())
    for (const result of effects) body.hit(body.state.round, result.targets.map(target => ({target, damage: hit.damage})), i)
    assert.equal(hitStun(hit.damage).canStagger, i > 0)
    if (i === 0) assert.equal(body.state.hp.cpu, 300)
  }
  assert.deepEqual(seen, [60,20])
  assert.equal(body.state.hp.cpu, 200)
  assert.equal(walls.get('cpu', 1), undefined)
})

test('fast sweeps use a moving rectangular shield, allow edges and overflight, and prioritize the body from behind', () => {
  const walls = createBarriers()
  walls.deploy('cpu', fixture('neutral', 'barrier', 100), 0)
  const shield = walls.get('cpu',1)!
  const face = barrierPose(shield, pose)
  assert.ok(barrierIntersection(shield, a,b,.1,pose,pose) < 1)
  assert.equal(barrierIntersection(shield, p(face.x+shield.width/2+.09, face.y+shield.height/2+.09, 5),
    p(face.x+shield.width/2+.09, face.y+shield.height/2+.09, -6), .1,pose,pose), Infinity)
  const left = { ...pose, cpu: p(-3,0,-5) }, right = { ...pose, cpu: p(3,0,-5) }
  assert.ok(barrierIntersection(shield, p(0,1.18,face.z+2),p(0,1.18,face.z-2),.1,left,right) < 1)
  const move = createGuardedContact(walls,'player',fixture('neutral','projectile'),false,0,() => assert.fail('body hit first'))
  assert.deepEqual(move.sweep(b,a,.13,[target],{},frame())[0].targets, ['cpu'])
  const own = createBarriers()
  own.deploy('player', fixture('neutral','barrier',90),0)
  const through = createGuardedContact(own,'player',fixture('neutral','beam'),false,0,() => assert.fail('own attack'))
  assert.deepEqual(through.sweep(a,b,.05,[target],{},frame())[0].targets, ['cpu'])
  assert.equal(through.damage,60)
  assert.equal(own.get('player',1)!.durability,90)
})

test('the same moving shield stops a re-aimed homing shot and lets an out-of-range fixed or high shot pass', () => {
  for (const homing of [false, true]) {
    const walls = createBarriers()
    walls.deploy('cpu', fixture('neutral', 'barrier', 100), 0)
    const positions = createDuelPositions(pose.player, pose.cpu)
    const poseAt = positions.step(() => 0, f => 2.6 * f)
    const start = new Vector3().copy(a), destination = new Vector3(0, 1.18, -5)
    const aim = createAim(destination, homing), path = makeFlight(start, destination, null, null, .13)
    let guards = 0, last = start
    const contact = createGuardedContact(walls, 'player', fixture('neutral', 'projectile'), false, 0, () => guards++)
    const victim = (f: number): HitTarget => ({ id: 'cpu', spheres: [{ ...poseAt(f).cpu, y: 1.18, radius: .4 }] })
    for (let i = 1; i <= 40; i++) {
      const before = (i - 1) / 40, after = i / 40
      const next = flightPoint(path, after, .13)
      aim.steer(next, after, victim(after).spheres[0])
      const results = contact.sweep(last, next, .13, [victim(after)], { previous: victim(before).spheres },
        { pose: t => poseAt(before + (after - before) * t), time: () => 1 })
      if (results.some(result => result.stop)) break
      last = next
    }
    assert.equal(guards, homing ? 1 : 0)
    const shield = walls.get('cpu', 1)!
    const high = barrierPose(shield, pose).y + shield.height / 2 + .25
    assert.equal(barrierIntersection(shield, p(0, high, 5), p(0, high, -6), .13, pose, pose), Infinity)
  }
})

test('laser and penetrating hits consume per attack once, still require a body hit and respect invulnerability', () => {
  const walls = createBarriers()
  const events: number[] = []
  const spell = fixture('neutral','beam')
  const block = fixture('neutral','barrier',100)
  walls.deploy('cpu',block,0)
  const pierce = createGuardedContact(walls,'player',spell,true,0, result => events.push(result.blocked))
  const front = p(0,1.18,-4)
  assert.deepEqual(pierce.sweep(a,front,.06,[target],{},frame()),[])
  walls.deploy('cpu',block,1.5)
  const results = pierce.sweep(front,b,.06,[target],{immune: () => true},frame(2))
  assert.ok(results.some(item => 'avoided' in item && item.avoided))
  assert.equal(pierce.damage,18)
  assert.deepEqual(events,[42])
  assert.equal(walls.get('cpu',2)!.durability,100)
  const beam = createGuardedContact(walls,'player',spell,false,0, result => events.push(result.blocked))
  assert.ok('shielded' in beam.sweep(a,b,.06,[target],{},frame(2))[0])
  assert.equal(beam.damage,0)
  assert.deepEqual(events,[42,60])
})

test('blast only uses an intervening shield and cannot add a second hit to a direct impact', () => {
  const walls = createBarriers()
  const fired = fixture('neutral','burst')
  walls.deploy('cpu',fixture('neutral','barrier',40),0)
  const split = createGuardedContact(walls,'player',fired,false,2.6, () => {})
  assert.deepEqual(split.finish(p(0,1.18,-3.1),[target],false,pose,1)?.targets,['cpu'])
  assert.equal(split.damage,20)
  walls.deploy('cpu',fixture('neutral','barrier',90),1)
  const behind = createGuardedContact(walls,'player',fired,false,2.6, () => assert.fail('barrier behind blast and body'))
  assert.deepEqual(behind.finish(p(0,1.18,-5.8),[target],false,pose,1)?.targets,['cpu'])
  assert.equal(behind.damage,60)
  const direct = createGuardedContact(createBarriers(),'player',fired,true,2.6, () => {})
  assert.deepEqual(direct.sweep(a,b,.18,[target],{},frame())[0].targets,['cpu'])
  assert.equal(direct.finish(b,[target],false,pose,1),null)
})

test('all five CPU recipes are recognized normally and the decision uses visible threat, recent hits and cooldown', () => {
  for (const recipe of cpuGuardRecipes) {
    for (const value of [.04,.23,.5,.81,.98]) {
      const { magic } = analyze({revision:1,sheet:cpuSheet(recipe,() => value)})
      assert.equal(magic.spells.length,1)
      assert.equal(magic.spells[0].element,recipe.expected)
      assert.equal(magic.spells[0].combat.delivery,'barrier')
      assert.ok(magic.spells[0].combat.barrierDurability)
    }
  }
  const guard = createCpuGuard('NORMAL', () => .06)
  assert.equal(guard.choose(1,.2,false),undefined)
  guard.observe(2,['fire'])
  assert.equal(guard.choose(3,1,true),undefined)
  assert.equal(guard.choose(3,1,false)?.expected,'water')
  guard.hit(9)
  assert.equal(guard.choose(9,.3,false),undefined)
  assert.equal(guard.choose(10,.3,false),undefined)
  guard.hit(17)
  assert.ok(guard.choose(17,.3,false))
  guard.reset()
  assert.equal(guard.choose(17,.3,false),undefined)
})
