import { Scene, Vector3 } from 'three'
import { cpuSettings, cpuSheet, cpuRecipes, cpuGuardRecipes } from '../src/duel/cpu-recipes.ts'
import { createCpu } from '../src/duel/cpu.ts'
import { createCpuMovement, isCpuChanting } from '../src/duel/cpu-movement.ts'
import { createSheetAnalyzer } from '../src/recognition/analyze.ts'
import { createDuel, opponentOf } from '../src/duel/state.ts'
import { createDuelPositions, createMotion, createStagger } from '../src/duel/movement.ts'
import { createWizard } from '../src/duel/wizard.ts'
import { createAim } from '../src/duel/collision.ts'
import { createBarriers, createGuardedContact, spellAffinity } from '../src/duel/barrier.ts'
import { createCpuGuard } from '../src/duel/cpu-guard.ts'
import { shotFlight } from '../src/duel/predictive-aim.ts'
import { shotOrigin, spellOrigin, flightPoint } from '../src/casting/trajectory.ts'
import { combatSettings } from '../src/magic/combat-settings.ts'
import { rangeSettings } from '../src/casting/settings.ts'

const analyze = createSheetAnalyzer()
const wizard = createWizard(new Scene())
const up = new Vector3(0, 1, 0)
const dt = 1 / 60, cap = 150, trials = 20
const fighters = ['player', 'cpu']
const counts = () => ({ player: 0, cpu: 0 })
const base = cpuRecipes.slice(0, 4).concat(cpuRecipes[6]).map(recipe =>
  analyze({ revision: 0, sheet: cpuSheet(recipe, () => .5) }).magic.spells[0])
const homingSheet = cpuSheet(cpuRecipes[0], () => .5)
homingSheet.strokes.push({ id: 1, points: Array.from({ length: 32 }, (_, i) => {
  const t = i / 31
  return { x: 165 + 78 * t ** 2, y: 117 - 86 * t, time: 1500 + i * 12 }
}) })
const playerWall = analyze({ revision: 0, sheet: cpuSheet(cpuGuardRecipes[0], () => .5) }).magic.spells[0]
const homing = analyze({ revision: 0, sheet: homingSheet }).magic.spells[0]
if (!homing.behavior?.aids.includes('homing')) throw new Error('Homing fixture was not recognized')

function rng(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

function fight(scenario, predictive, seed, defense = false) {
  const positions = createDuelPositions({ x: 0, y: 1.52, z: 5.34 }, wizard.root.position)
  const movement = createCpuMovement('NORMAL', rng(seed + 10000))
  const barriers = createBarriers()
  const guard = createCpuGuard('NORMAL', rng(seed + 30000))
  const motion = { player: createMotion(), cpu: createMotion(movement.profile.speed) }
  const stagger = Object.fromEntries(fighters.map(id =>
    [id, createStagger(combatSettings.stagger.minDamage, combatSettings.stagger.seconds)]))
  const duel = createDuel(() => {})
  const shots = counts(), hits = counts(), damage = counts(), absorbed = counts(), deployed = counts()
  const active = [], pending = []
  const speed = counts()
  let now = 0, pinned = false, playerCasts = 0, nextPlayer = 1 + rng(seed + 20000)(), analysis
  const repeat = scenario === 'fireball' || scenario === 'homing'
  const single = typeof scenario === 'number'
  const moving = scenario !== 'idle'
  const aimAt = (id, pose) => ({ ...pose[id], y: pose[id].y + (id === 'cpu' ? 1.18 : 0) })
  const targets = (id, pose) => [{ id, spheres: id === 'cpu'
    ? wizard.hitSpheres(pose.angle, pose.cpu)
    : [{ ...pose.player, radius: .54 }, { ...pose.player, y: pose.player.y - .65, radius: .47 }] }]
  function launch(spell, caster) {
    if (!spell.combat.activation.success) return
    if (spell.combat.delivery === 'barrier') {
      if (defense) {
        barriers.deploy(caster, spell, now)
        deployed[caster]++
      }
      return
    }
    const pose = positions.pose
    const target = opponentOf(caster)
    const { display } = cpuSettings
    const width = caster === 'cpu' ? display.width : 1
    const offset = caster === 'cpu' ? new Vector3(display.x, display.y, display.z) : new Vector3(0, .5, -.86)
    const center = offset.applyAxisAngle(up, pose.angle).add(new Vector3().copy(pose[caster]))
    const origin = spell.launch ? spellOrigin(center, spell.launch.position, width, 1.2, pose.angle) : center
    if (caster === 'player') {
      movement.observe(now)
      if (defense) guard.observe(now, spellAffinity(spell))
    }
    const behavior = spell.behavior
    const scale = (1 + (behavior?.outer.circleLayers ?? 0) * .17) *
      (1 + ((spell.evolution?.stage ?? 1) - 1) * .18) * (spell.launch?.sizeScale ?? 1)
    const blastRadius = spell.form === 'burst' || behavior?.effects.some(effect => effect.kind === 'blast' && effect.trigger === 'impact')
      ? spell.combat.attackRange : 0
    for (const shot of (behavior?.shots ?? [{ position: { x: 0, y: 0 }, relativeSize: null }]).slice(0, rangeSettings.shotLimit)) {
      const radius = Math.min(.29, (shot.relativeSize === null ? .19 : .105 + shot.relativeSize * .29) * scale)
      const start = shotOrigin(origin, shot.position, width, radius, pose.angle)
      const flight = shotFlight(spell, start, aimAt(target, pose), radius,
        { positions, caster, pinned, speed: predictive ? speed : counts() })
      const aim = createAim(flight.destination, Boolean(flight.homing) && flight.travel > 0)
      const piercing = Boolean(behavior?.aids.includes('penetration'))
      const contact = createGuardedContact(barriers, caster, spell, piercing, blastRadius, event => {
        absorbed[event.barrier.owner] += event.blocked
      })
      const outbound = flight.destination.clone().sub(flight.curve.getPoint(.94)).normalize().multiplyScalar(rangeSettings.penetrationDistance)
      const lifetime = Math.min(flight.travel + (piercing ? .22 : 0), spell.combat.durationSeconds)
      const sample = (time, at) => {
        const progress = flight.travel ? time / flight.travel : time
        const point = progress <= 1 ? flightPoint(flight.curve, progress, radius)
          : flight.destination.clone().addScaledVector(outbound, (time - flight.travel) / .22)
        aim.steer(point, progress, aimAt(target, at))
        point.y = Math.max(rangeSettings.floorClearance + radius, point.y)
        return point
      }
      const immune = time => motion[target].invulnerable(time)
      const register = result => {
        if (result?.targets.length && contact.damage > 0) {
          hits[caster]++
          pending.push({ target, damage: contact.damage })
        }
      }
      shots[caster]++
      let age = 0, last = start
      function step(at, from, frameSeconds) {
        const end = Math.min(lifetime, age + frameSeconds)
        const laser = flight.travel === 0
        const steps = laser ? 20 : Math.max(1, Math.ceil((end - age) / .016))
        let previous = targets(target, at(0)), before = 0
        for (let i = 1; i <= steps; i++) {
          const seconds = age + (end - age) * i / steps
          const fraction = laser ? 1 : (seconds - age) / frameSeconds
          const next = targets(target, at(fraction))
          const point = sample(laser ? i / steps : seconds, at(fraction))
          const beamRadius = .037 + Math.min(.29, radius * (.76 + spell.combat.attackRange * .55)) * .23
          for (const result of contact.sweep(last, point, laser ? beamRadius : radius, next, {
            previous: previous[0].spheres,
            immune: t => immune(from + frameSeconds * (before + (fraction - before) * t)),
            at: t => targets(target, at(before + (fraction - before) * t)),
          }, {
            pose: t => at(before + (fraction - before) * t),
            time: t => from + frameSeconds * (before + (fraction - before) * t),
          })) {
            register(result)
            if (result.stop) return true
          }
          last = point
          previous = next
          before = fraction
        }
        age = end
        if (laser || end >= lifetime) {
          register(contact.finish(last, previous, immune(from + frameSeconds * before), at(before), from + frameSeconds * before))
          return true
        }
        return false
      }
      if (flight.travel === 0) step(() => pose, now, 0)
      else active.push(step)
    }
  }
  const cpu = createCpu(request => { analysis = request }, (_sheet, result) => {
    for (const spell of result.magic.spells) launch(spell, 'cpu')
  }, rng(seed), defense ? () => guard.choose(now, duel.state.hp.cpu / duel.state.maxHp, Boolean(barriers.get('cpu', now))) : undefined)
  movement.reset()
  duel.start(0)
  cpu.start(duel.state.round)
  for (let frame = 1; frame <= cap / dt && duel.active(duel.state.round); frame++) {
    const from = (frame - 1) * dt
    now = frame * dt
    const blocked = id => motion[id].view(from).blocked || stagger[id].remaining(from) > 0
    const roll = movement.step(from, blocked('cpu'))
    if (roll) motion.cpu.start(from, roll)
    const axis = moving ? scenario === 'reverse' && Math.floor(from / .68) % 2 ? -1 : 1 : 0
    const travel = {
      player: motion.player.travel(from, now, axis, false, stagger.player.until),
      cpu: motion.cpu.travel(from, now, movement.axis, isCpuChanting(cpu.view.phase), stagger.cpu.until),
    }
    for (const id of fighters) speed[id] = blocked(id) ? 0 : travel[id](1) / dt
    pinned = fighters.some(id => stagger[id].remaining(now) > 0)
    const poseAt = positions.step(travel.player, travel.cpu, pinned)
    for (let i = active.length - 1; i >= 0; i--) if (active[i](poseAt, from, dt)) active.splice(i, 1)
    if ((repeat || single) && now >= nextPlayer && !blocked('player')) {
      const attack = single ? base[scenario] : scenario === 'homing' ? homing : base[0]
      playerCasts++
      const ward = defense && repeat && playerCasts % 4 === 0 && !barriers.get('player', now)
      launch(ward ? playerWall : attack, 'player')
      nextPlayer = single ? Infinity : now + 2.6
    }
    for (const id of fighters) {
      const strongest = Math.max(0, ...pending.filter(hit => hit.target === id).map(hit => hit.damage))
      if (stagger[id].apply(strongest, now)) {
        motion[id].interrupt(now)
        speed[id] = 0
      }
    }
    if (analysis) {
      cpu.receive(analysis.revision, analyze(analysis))
      analysis = undefined
    }
    cpu.step(Math.max(0, now - Math.max(from, stagger.cpu.until, motion.cpu.lockedUntil)))
    const applied = duel.hit(duel.state.round, pending.splice(0), now * 1000)
    if (defense && applied.cpu > 0) guard.hit(now)
    for (const id of fighters) damage[opponentOf(id)] += applied[id]
  }
  return { shots, hits, damage, absorbed, deployed, phase: duel.state.phase, seconds: now }
}

const rate = (n, d) => d ? (100 * n / d).toFixed(1) : '—'
if (process.argv.includes('--barriers')) {
  console.log(`condition | barriers | player hit% | CPU hit% | player blocked | CPU blocked | player walls | CPU walls | avg s | timeout% | player win% (${trials} trials, ${cap}s cap)`)
  for (const scenario of ['idle', 'reverse', 'fireball', 'homing']) for (const defense of [false, true]) {
    const results = Array.from({ length: trials }, (_, i) => fight(scenario, true, 12345 + i, defense))
    const sum = select => results.reduce((n, result) => n + select(result), 0)
    console.log([
      scenario, defense ? 'after' : 'before',
      ...fighters.map(id => rate(sum(r => r.hits[id]), sum(r => r.shots[id]))),
      ...fighters.map(id => (sum(r => r.absorbed[id]) / trials).toFixed(1)),
      ...fighters.map(id => (sum(r => r.deployed[id]) / trials).toFixed(1)),
      (sum(r => r.seconds) / trials).toFixed(1),
      rate(sum(r => r.phase === 'fighting'), trials),
      rate(sum(r => r.phase === 'victory'), trials),
    ].join(' | '))
  }
  process.exit(0)
}
console.log('condition | aim | player hit% | CPU hit% | player dmg | CPU dmg | player win% | CPU win% | avg s | median s | timeout%')
for (const scenario of ['idle', 'one-way', 'reverse', 'fireball', 'homing', 0, 1, 2, 3, 4]) {
  for (const predictive of [false, true]) {
    const results = Array.from({ length: trials }, (_, i) => fight(scenario, predictive, 12345 + i))
    const sum = select => results.reduce((n, result) => n + select(result), 0)
    const times = results.map(result => result.seconds).sort((a, b) => a - b)
    console.log([
      base[scenario]?.element ?? scenario, predictive ? 'after' : 'before',
      ...fighters.map(id => rate(sum(r => r.hits[id]), sum(r => r.shots[id]))),
      ...fighters.map(id => (sum(r => r.damage[id]) / trials).toFixed(1)),
      rate(sum(r => r.phase === 'victory'), trials), rate(sum(r => r.phase === 'defeat'), trials),
      (sum(r => r.seconds) / trials).toFixed(1), ((times[9] + times[10]) / 2).toFixed(1),
      rate(sum(r => r.phase === 'fighting'), trials),
    ].join(' | '))
  }
}
