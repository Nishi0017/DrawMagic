import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { flightPoint, makeFlight, shotOrigin } from '../src/casting/trajectory.ts'
import { createDuelClock } from '../src/duel/clock.ts'
import { createContact, type HitTarget } from '../src/duel/collision.ts'
import { chooseRecipe, createCpu } from '../src/duel/cpu.ts'
import { cpuRecipes, cpuSettings, cpuSheet } from '../src/duel/cpu-recipes.ts'
import { createDuel, opponentOf, type DuelHit } from '../src/duel/state.ts'
import { createSheetAnalyzer } from '../src/recognition/analyze.ts'
import type { AnalysisRequest, AnalysisResult } from '../src/recognition/protocol.ts'
import { makeSheet, point as p } from './evaluation-fixtures.ts'

function rng(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

const analyze = createSheetAnalyzer()
function matches(recipe: typeof cpuRecipes[number], result: AnalysisResult) {
  const [spell] = result.magic.spells
  return result.magic.spells.length === 1 && spell.element === recipe.expected &&
    spell.combat.shotCount === recipe.shots && spell.behavior?.outer.circleLayers === recipe.rings
}

test('all eight templates generate the expected spells through the shared analyzer', () => {
  assert.equal(cpuRecipes.length, 8)
  assert.equal(cpuRecipes.reduce((sum, recipe) => sum + recipe.weight, 0), 100)
  for (const recipe of cpuRecipes) {
    const sheet = cpuSheet(recipe, () => .5, 0)
    assert.ok(matches(recipe, analyze({ revision: 1, sheet })), recipe.name)
    assert.equal(sheet.strokes.length, recipe.strokes.length)
  }
})

test('distortion is reproducible, keeps stroke order and normally retains the intended spell', t => {
  let intended = 0, succeeded = 0, attempts = 0
  for (const recipe of cpuRecipes) {
    for (let seed = 1; seed <= 16; seed++) {
      const sheet = cpuSheet(recipe, rng(seed))
      assert.deepEqual(sheet, cpuSheet(recipe, rng(seed)))
      assert.notDeepEqual(sheet, cpuSheet(recipe, rng(seed + 1)))
      const result = analyze({ revision: ++attempts, sheet })
      if (result.magic.activation.successCount) succeeded++
      if (matches(recipe, result)) intended++
    }
  }
  assert.ok(succeeded / attempts >= .98)
  assert.ok(intended / attempts >= .94)
  t.diagnostic(`${succeeded}/${attempts} casts succeeded, ${intended}/${attempts} matched the recipe`)
})

test('weights retain recipe order and never select the preceding spell again', () => {
  assert.equal(chooseRecipe(() => 0, null), cpuRecipes[0])
  assert.equal(chooseRecipe(() => .20, null), cpuRecipes[1])
  assert.equal(chooseRecipe(() => .99999, null), cpuRecipes.at(-1))
  const random = rng(134)
  let previous = null
  for (let i = 0; i < 300; i++) {
    const next: (typeof cpuRecipes)[number] = chooseRecipe(random, previous)
    assert.notEqual(next, previous)
    previous = next
  }
})

test('advances by game time and waits for the actual analysis result before firing', () => {
  const requests: AnalysisRequest[] = [], casts: number[] = []
  const cpu = createCpu(request => requests.push(request), (_, result, round) => {
    casts.push(round)
    assert.equal(result.magic.spells[0].element, 'fire')
  }, () => 0)
  cpu.start(4)
  cpu.step(2.9)
  assert.equal(cpu.view.phase, 'idle')
  cpu.step(.2)
  assert.equal(cpu.view.phase, 'prepare')
  cpu.step(.5)
  assert.equal(cpu.view.phase, 'draw')
  const sheet = cpu.view.sheet
  const progress = cpu.view.progress
  cpu.step(.5)
  assert.equal(cpu.view.sheet, sheet)
  assert.ok(cpu.view.progress > progress)
  cpu.step(1.1)
  assert.equal(cpu.view.phase, 'analyze')
  assert.equal(casts.length, 0)
  const request = requests[0]
  cpu.receive(request.revision, analyze(request))
  cpu.step(cpuSettings.charge + .001)
  assert.equal(cpu.view.phase, 'release')
  assert.deepEqual(casts, [4])
  cpu.step(cpuSettings.release + 1.8)
  assert.equal(cpu.view.phase, 'idle')
  cpu.step(.25)
  assert.equal(cpu.view.recipe, cpuRecipes[1])
})

test('cancellation during drawing or analysis rejects stale work and failed sheets never fire', () => {
  const sent: AnalysisRequest[] = [], casts: number[] = []
  const cpu = createCpu(request => sent.push(request), (_, __, round) => casts.push(round), () => 0)
  cpu.start(1)
  cpu.step(4)
  assert.equal(cpu.view.phase, 'draw')
  cpu.stop()
  cpu.step(10)
  assert.equal(sent.length, 0)
  cpu.start(2)
  cpu.step(6)
  const old = sent[0]
  cpu.stop()
  cpu.start(3)
  cpu.step(6)
  const latest = sent[1]
  cpu.receive(old.revision, analyze(old))
  cpu.step(.5)
  assert.equal(cpu.view.phase, 'analyze')
  const blank = analyze({ ...latest, sheet: makeSheet() })
  cpu.receive(latest.revision, blank)
  cpu.step(0)
  assert.equal(cpu.view.phase, 'failed')
  assert.deepEqual(casts, [])
  cpu.step(1)
  assert.equal(cpu.view.phase, 'idle')
})

test('suspending game time prevents catch-up after a hidden tab returns', () => {
  const clock = createDuelClock()
  const cpu = createCpu(() => {}, () => {}, () => 0)
  cpu.start(1)
  cpu.step(clock.tick(0))
  cpu.step(clock.tick(1250))
  clock.suspend()
  cpu.step(clock.tick(80_000))
  assert.equal(clock.seconds, 1.25)
  assert.equal(cpu.view.phase, 'idle')
  cpu.step(clock.tick(82_000))
  assert.equal(cpu.view.phase, 'prepare')
  clock.reset()
  assert.equal(clock.seconds, 0)
})

test('CPU damage and casts are separate from player records, with simultaneous KOs and old-round rejection', () => {
  const duel = createDuel(() => {})
  duel.start(0)
  const round = duel.state.round
  assert.equal(opponentOf('cpu'), 'player')
  assert.equal(opponentOf('player'), 'cpu')
  duel.cast(round, 'cpu')
  duel.cast(round, 'player')
  duel.cast(round, 'cpu')
  duel.hit(round, [{ target: 'player', damage: 300 }, { target: 'cpu', damage: 300 }], 500)
  assert.equal(duel.state.phase, 'draw')
  assert.equal(duel.state.cpuCasts, 2)
  assert.equal(duel.state.casts, 1)
  assert.equal(duel.state.damageDealt, 300)
  duel.prepare()
  duel.start(0)
  assert.equal(duel.state.cpuCasts, 0)
  assert.equal(duel.cast(round, 'cpu'), false)
  assert.equal(duel.hit(round, [{ target: 'player', damage: 300 }], 500).player, 0)
})

test('a simulated idle player is defeated by repeated CPU sweeps', t => {
  const times: number[] = []
  let shots = 0, offeredDamage = 0
  const player = new Vector3(0, 1.52, 5.34)
  const display = cpuSettings.display
  const target: HitTarget = { id: opponentOf('cpu'), spheres: [{ x: player.x, y: player.y, z: player.z, radius: .54 }] }
  for (let seed = 1; seed <= 12; seed++) {
    const clock = createDuelClock()
    clock.reset(0)
    const duel = createDuel(() => {})
    const landings: { at: number; hit: DuelHit }[] = []
    let elapsed = 0, request: AnalysisRequest | undefined
    const cpu = createCpu(next => { request = next }, (_, result, round) => {
      duel.cast(round, 'cpu')
      for (const spell of result.magic.spells) {
        const speed = spell.combat.projectileSpeed
        if (!spell.combat.activation.success || speed === null) continue
        for (const shot of spell.behavior?.shots ?? [{ position: p(0, 0) }]) {
          const start = shotOrigin(new Vector3(display.x, display.y, -5 + display.z), shot.position, display.width, .19)
          const path = makeFlight(start, player, spell.behavior?.trajectory ?? null, null, .19)
          const contact = createContact(false, 0)
          let previous = start
          for (let step = 1; step <= 30; step++) {
            const next = flightPoint(path, step / 30, .19)
            const hits = contact.sweep(previous, next, .19, [target])
            if (hits.length) {
              const travel = path.getLength() * step / 30 / speed
              landings.push({ at: elapsed + travel, hit: { target: 'player', damage: spell.combat.perShotPower } })
              shots++
              offeredDamage += spell.combat.perShotPower
              break
            }
            previous = next
          }
        }
      }
    }, rng(seed))
    duel.start(0)
    cpu.start(duel.state.round)
    while (duel.state.phase === 'fighting' && elapsed < 150) {
      elapsed += .05
      if (request) {
        cpu.receive(request.revision, analyze(request))
        request = undefined
      }
      const dt = clock.tick(elapsed * 1000)
      assert.ok(Math.abs(dt - .05) < 1e-9)
      cpu.step(dt)
      const hits: DuelHit[] = []
      for (let i = landings.length - 1; i >= 0; i--) {
        if (landings[i].at <= elapsed) hits.push(landings.splice(i, 1)[0].hit)
      }
      duel.hit(duel.state.round, hits, elapsed * 1000)
    }
    assert.equal(duel.state.phase, 'defeat')
    assert.equal(duel.state.hp.cpu, 300)
    assert.equal(duel.state.casts, 0)
    times.push(elapsed)
  }
  const mean = times.reduce((sum, value) => sum + value, 0) / times.length
  t.diagnostic(`12 idle trials: ${Math.min(...times).toFixed(1)}–${Math.max(...times).toFixed(1)} s, mean ${mean.toFixed(1)} s; mean damage per scheduled hit ${(offeredDamage / shots).toFixed(1)}`)
})
