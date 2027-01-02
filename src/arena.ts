import * as T from 'three'
import type { Cast } from './magic/analysis-queue.ts'
import type { BasicMagic } from './magic/generate.ts'
import type { Element } from './magic/definitions.ts'
import { castStrength } from './parchment/cast-art.ts'
import { buildField } from './casting/field.ts'
import { createParticles } from './casting/particles.ts'
import { createVisuals } from './casting/visuals.ts'
import { flightPoint, shotOrigin, spellOrigin } from './casting/trajectory.ts'
import { palette, rangeSettings as s } from './casting/settings.ts'
import { createAim, forecastImpact, type ContactFrame, type HitSphere, type HitTarget, type Point3 } from './duel/collision.ts'
import { opponentOf, type createDuel, type DuelHit, type Fighter } from './duel/state.ts'
import { createCpu } from './duel/cpu.ts'
import { createCpuGuard } from './duel/cpu-guard.ts'
import { barrierDimensions, barrierPose, createBarriers, createGuardedContact, spellAffinity, type GuardResult } from './duel/barrier.ts'
import { createBarrierVisuals } from './casting/barrier-visuals.ts'
import { barrierOutline } from './casting/barrier-effects-model.ts'
import type { Shape } from './recognition/recognize.ts'
import { createCpuVisuals } from './duel/cpu-visuals.ts'
import { createDuelClock } from './duel/clock.ts'
import { createDuelPositions, createMotion, createStagger, movementSettings as motion, tangentialDistance, type Direction } from './duel/movement.ts'
import { createCpuMovement, isCpuChanting } from './duel/cpu-movement.ts'
import { shotFlight } from './duel/predictive-aim.ts'
import { setupMovementInput } from './duel/movement-input.ts'
import { combatSettings } from './magic/combat-settings.ts'
import type { InkActivity } from './parchment/input.ts'
import type { AnalysisResult } from './recognition/protocol.ts'
import { createWizard } from './duel/wizard.ts'
import type { PaperArrival } from './casting/sync.ts'
import { setupQuality, qualityTiers } from './casting/quality.ts'
import { createVfxArt } from './casting/vfx-art.ts'
import { createTrailPool } from './casting/vfx-flight.ts'
import { createImpacts } from './casting/vfx-impact.ts'
import { visualPower, visualProfile, visualRandom, vfxSettings, type VisualProfile } from './casting/vfx-profile.ts'
import type { Sheet } from './parchment/sheet.ts'

const appearance = (spell: BasicMagic) => spell.fusion?.primary ?? spell.element
const accent = (spell: BasicMagic) => spell.fusion?.secondary ?? spell.element
const timingLabels = { drawing: '描画中', grace: '猶予中', recovering: '回復中', normal: '通常状態' }

interface Animation {
  age: number
  duration: number
  step: (age: number, dt: number) => boolean | void
  cleanup: () => void
}

export function createArena(canvas: HTMLCanvasElement, damageLabel: HTMLOutputElement, duel: ReturnType<typeof createDuel>, lockParchment: (locked: boolean) => void, swayParchment: (speed: number, realDt: number) => void) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(53, 1, 0.08, 65)
  camera.position.set(s.camera.x, s.camera.y, s.camera.z)
  camera.lookAt(0, 1.28, -7.4)
  camera.updateMatrixWorld()
  const target = new T.Vector3(s.target.x, s.target.y, s.target.z)
  const targetView = buildField(scene)
  const wizard = createWizard(scene)
  let duelMode = false
  let cpuReaction = 0
  const clock = createDuelClock()
  const arena = canvas.parentElement!
  const slowTint = arena.querySelector<HTMLElement>('#drawing-slow')!
  const timing = arena.querySelector<HTMLOutputElement>('#duel-timing')!
  const movementDebug = arena.querySelector<HTMLOutputElement>('#duel-movement')!
  const dodgeFlash = arena.querySelector<HTMLElement>('#just-dodge')!
  const cpuVisuals = createCpuVisuals(scene)
  const playerPosition = new T.Vector3(s.camera.x, 1.52, s.camera.z - 1.46)
  const positions = createDuelPositions(playerPosition.clone(), wizard.root.position.clone())
  const difficulty = 'NORMAL'
  const cpuMovement = createCpuMovement(difficulty)
  const cpuGuard = createCpuGuard(difficulty)
  const barriers = createBarriers()
  const motionFor = { player: createMotion(), cpu: createMotion(cpuMovement.profile.speed) }
  const stagger = {
    player: createStagger(combatSettings.stagger.minDamage, combatSettings.stagger.seconds),
    cpu: createStagger(combatSettings.stagger.minDamage, combatSettings.stagger.seconds),
  }
  const forecasts = new Set<(target: HitTarget, roll: number) => void>()
  let samplePose = (_fraction: number) => positions.pose
  let cpuFrom = 0, cpuTo = 0, cpuCastDt = 0
  const observedSpeed = { player: 0, cpu: 0 }
  let lastAim = ''
  let playerSpeed = 0, cpuSpeed = 0, stride = 0, gait = 0
  let combatFrom = 0, combatTo = 0, realAtFrame = 0, cpuAtFrame = 0, cpuPoseTime = 0
  let inkHeld = false, locked = false, rollNumber = 0, rewardedRoll = 0
  let justReason = '', feedbackUntil = 0
  const hitTargets: Record<Fighter, HitTarget[]> = { cpu: [], player: [] }
  const playerDamageLabel = canvas.parentElement!.querySelector<HTMLOutputElement>('#player-damage')!
  const playerFlash = canvas.parentElement!.querySelector<HTMLElement>('#player-hit')!
  let cpuWorker: Worker | undefined
  let cpuRequest: number | undefined
  let playerDamageFor = 0, redFor = 0, received = 0, lastPlayerDamageAt = -Infinity
  const pendingHits: DuelHit[] = []
  const currentAim = (caster: Fighter = 'player') => !duelMode ? target : caster === 'cpu' ? playerPosition : wizard.aim()
  const input = setupMovementInput(arena, () => acceptsInk() && !locked, startRoll)

  function playerSpheres(at: Point3): HitSphere[] {
    return [{ ...at, radius: .54 }, { ...at, y: at.y - .65, radius: .47 }]
  }

  function targetsAt(id: Fighter, fraction: number): HitTarget[] {
    const pose = samplePose(fraction)
    return [{ id, spheres: id === 'cpu' ? wizard.hitSpheres(pose.angle, pose.cpu) : playerSpheres(pose.player) }]
  }

  function setLocked(value: boolean) {
    if (locked === value) return
    locked = value
    lockParchment(value)
  }

  function breakInk(now: number) {
    inkHeld = false
    clock.release(now)
  }

  function startRoll(direction: Direction, now: number) {
    if (!acceptsInk() || locked) return
    breakInk(now)
    if (!motionFor.player.start(clock.seconds, direction)) return
    rollNumber++
    const oldTarget: HitTarget = { id: 'player', spheres: playerSpheres(playerPosition) }
    for (const forecast of forecasts) forecast(oldTarget, rollNumber)
    setLocked(true)
  }

  function awardDodge(roll: number, reason: string) {
    if (roll !== rollNumber || rewardedRoll === roll) return
    rewardedRoll = roll
    justReason = reason
    feedbackUntil = clock.view.realSeconds + motion.just.feedback
    clock.capCpu(motion.just.seconds, motion.just.cpuRate)
    const trail = playerPosition.clone().addScaledVector(forward, 1.4)
    if (!reduced.matches) {
      emit(trail, 'ice', 15, 1.4, .12, -.15, .34)
      pulse(trail, 'ice', .29, .27)
    }
  }

  const cpu = createCpu(request => {
    cpuRequest = request.revision
    if (cpuWorker) cpuWorker.postMessage(request)
    else cpu.receive(request.revision, null)
  }, (sheet, result, round) => {
    if (!duel.active(round) || !duelMode || !duel.cast(round, 'cpu')) return
    const spells = result.magic.spells.filter(spell => spell.combat.activation.success)
    if (!spells.length) return
    removeFormation(sheet)
    cpuVisuals.place(wizard.root)
    const center = cpuVisuals.center
    const element = appearance(spells[0])
    if (!profileFor(spells[0], result.shapes).base || spells[0].combat.delivery === 'barrier') {
      emit(center, element, 17, 1.3, .45, -.8, .32)
      pulse(center, element, .95, .25)
    }
    launchSpells(spells, center, cpuVisuals.width, sheet.width / sheet.height, 'cpu', result.shapes)
  }, Math.random, () => cpuGuard.choose(clock.cpuSeconds, duel.state.hp.cpu / duel.state.maxHp,
    Boolean(barriers.get('cpu', clock.seconds))))
  const particles = createParticles(scene)
  const barrierVisuals = createBarrierVisuals(scene, arena, (point, color, count, spread, lift, gravity, life, random) =>
    particles.burst(point, color, count, spread, lift, gravity, life, false, random))
  const art = createVisuals()
  const dynamicArt = createVfxArt()
  const dynamicTrail = createTrailPool(scene)
  const impacts = createImpacts(scene, dynamicArt.debris.rock, dynamicArt.debris.crystal)
  const quality = setupQuality(arena, () => { applyQuality(); wake() })
  const tier = () => qualityTiers[quality.level]
  const randomVfx = visualRandom(crypto.getRandomValues(new Uint32Array(1))[0])
  const profiles = new WeakMap<BasicMagic, VisualProfile>()
  type Formation = { offset: T.Vector3; radius: number; visual: ReturnType<typeof dynamicArt.acquire> }
  const formations = new Map<Sheet, Formation[]>()
  let formationCount = 0
  const formationAxis = new T.Vector3(0, 1, 0)
  const formationDirection = new T.Vector3()
  let cpuFormation: Sheet | undefined
  let visualNow = 0
  let releaseKick = 0
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const animations: Animation[] = []
  let frame = 0, previous = 0, activeShots = 0
  let removeLabWall: (() => void) | undefined
  let targetPulse = 0, targetColor = new T.Color('#fff1dd')
  let frameMs = 16.7
  let requestedRatio = 1, renderRatio = 1
  const lastImpact = new Map<Element, number>()
  const forward = camera.getWorldDirection(new T.Vector3())
  const work = new T.Vector3()
  let lastDamageAt = -Infinity, summedDamage = 0, hitCount = 0, damageTimeout: ReturnType<typeof setTimeout>

  function showDamage(amount: number, now: number, hits = 1) {
    if (now - lastDamageAt > s.damageMergeMs) {
      summedDamage = 0
      hitCount = 0
    }
    lastDamageAt = now
    summedDamage += amount
    hitCount += hits
    const value = Number(summedDamage.toFixed(1))
    damageLabel.value = hitCount === 1 ? `${value}` : `${value} · ${hitCount}発`
    damageLabel.hidden = false
    clearTimeout(damageTimeout)
    damageTimeout = setTimeout(() => { damageLabel.hidden = true }, s.damageVisibleMs)
  }

  function wake() {
    if (!frame && !document.hidden) {
      if (performance.now() - previous > 300) quality.resetSample()
      previous = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }

  function updateTiming() {
    const { rate, spent, phase, realSeconds, gameSeconds } = clock.view
    const strength = String(Math.round((1 - rate) * 100) / 100)
    if (slowTint.style.opacity !== strength) slowTint.style.opacity = strength
    if (timing.hidden || timing.parentElement!.hidden) return
    const line = `${timingLabels[phase]} · 速度 ${rate.toFixed(2)}倍 · スロー経過 ${spent.toFixed(2)}秒 · 実時間 ${realSeconds.toFixed(2)}秒 · ゲーム内 ${gameSeconds.toFixed(2)}秒`
    if (timing.value !== line) timing.value = line
    const view = motionFor.player.view(gameSeconds)
    const phases = { ready: '通常', startup: '開始', dodge: '無敵', finish: '終了動作', recovery: '後隙' }
    const just = clock.cpuSlowRemaining
    const detail = `${Math.abs(playerSpeed) > .01 ? '移動中' : '静止'} ${playerSpeed.toFixed(2)} u/s · 角度 ${(positions.pose.angle * 180 / Math.PI).toFixed(1)}° · CPU ${cpuSpeed.toFixed(2)} u/s・${phases[motionFor.cpu.view(clock.cpuSeconds).phase]} · 回避 ${phases[view.phase]} · 無敵 ${view.immunity.toFixed(2)}秒 · 後隙 ${view.recovery.toFixed(2)}秒 · ジャスト回避 ${justReason || '未成立'} ${just.toFixed(2)}秒 · 硬直／耐性（自分） ${stagger.player.remaining(gameSeconds).toFixed(2)}／${stagger.player.resistance(gameSeconds).toFixed(2)}秒 · （CPU）${stagger.cpu.remaining(clock.cpuSeconds).toFixed(2)}／${stagger.cpu.resistance(clock.cpuSeconds).toFixed(2)}秒 · 全体／CPU／自分 ${rate.toFixed(2)}／${clock.cpuRate.toFixed(2)}／${rate.toFixed(2)}倍`
    const diagnostics = lastAim ? `${detail} · ${lastAim}` : detail
    if (movementDebug.value !== diagnostics) movementDebug.value = diagnostics
  }

  function tick(now: number) {
    if (document.hidden) {
      frame = 0
      if (duelMode) clock.suspend()
      return
    }
    const elapsed = Math.max(0, (now - previous) / 1000)
    const round = duel.state.round
    const fighting = duelMode && duel.active(round)
    const dt = fighting ? clock.tick(now) : Math.min(.20, elapsed)
    const gameMs = clock.seconds * 1000
    frameMs += (Math.min(80, elapsed * 1000) - frameMs) * 0.075
    previous = now
    if (elapsed > 0) quality.sample(elapsed * 1000)
    if (renderRatio !== qualityRatio()) applyQuality()
    if (fighting) {
      const real = clock.view.realSeconds - realAtFrame
      realAtFrame = clock.view.realSeconds
      combatFrom = clock.seconds - dt
      combatTo = clock.seconds
      cpuFrom = cpuAtFrame
      cpuTo = cpuAtFrame = clock.cpuSeconds
      const cpuBlocked = motionFor.cpu.view(cpuFrom).blocked || stagger.cpu.remaining(cpuFrom) > 0
      const dodge = cpuMovement.step(cpuFrom, cpuBlocked)
      if (dodge) motionFor.cpu.start(cpuFrom, dodge)
      const playerTravel = motionFor.player.travel(combatFrom, combatTo, input.axis, inkHeld, stagger.player.until)
      const cpuTravel = motionFor.cpu.travel(cpuFrom, cpuTo, cpuMovement.axis, isCpuChanting(cpu.view.phase), stagger.cpu.until)
      cpuCastDt = Math.max(0, cpuTo - Math.max(cpuFrom, stagger.cpu.until, motionFor.cpu.lockedUntil))
      // Only sample ordinary travel. Roll acceleration and partial lock frames
      // do not carry over as normal movement estimates.
      if (dt > 0) {
        observedSpeed.player = combatFrom >= Math.max(stagger.player.until, motionFor.player.lockedUntil)
          ? playerTravel(1) / dt : 0
      }
      if (cpuTo > cpuFrom) {
        observedSpeed.cpu = cpuFrom >= Math.max(stagger.cpu.until, motionFor.cpu.lockedUntil)
          ? cpuTravel(1) / (cpuTo - cpuFrom) : 0
      }
      samplePose = positions.step(playerTravel, cpuTravel,
        stagger.cpu.remaining(cpuTo) > 0 || stagger.player.remaining(combatTo) > 0)
      const before = samplePose(0)
      const after = positions.pose
      const playerDistance = tangentialDistance(before.player, after.player, after.angle)
      const cpuDistance = -tangentialDistance(before.cpu, after.cpu, after.angle)
      playerSpeed = real > 0 ? playerDistance / real : 0
      cpuSpeed = real > 0 ? cpuDistance / real : 0
      stride += Math.abs(cpuDistance)
      gait += (Math.min(1, Math.abs(cpuSpeed) / 2) - gait) * -Math.expm1(-real * 15)
      swayParchment(playerSpeed, real)
      wizard.root.position.copy(after.cpu)
      wizard.root.rotation.y = after.angle
      playerPosition.copy(after.player)
      hitTargets.cpu = targetsAt('cpu', 1)
      hitTargets.player = targetsAt('player', 1)
      setLocked(motionFor.player.view(combatTo).blocked || stagger.player.remaining(combatTo) > 0)
      updateCamera(gameMs)
    }
    // Walk backwards so completed objects can be removed without moving
    // an unprocessed object past the current iteration.
    for (let i = animations.length - 1; i >= 0; i--) {
      const effect = animations[i]
      effect.age = Math.min(effect.duration, effect.age + dt)
      const complete = effect.step(effect.age, dt)
      if (complete || effect.age >= effect.duration) {
        animations.splice(i, 1)
        effect.cleanup()
      }
    }
    if (fighting) {
      const upcoming = Math.max(0, ...pendingHits.filter(hit => hit.target === 'cpu').map(hit => hit.damage))
      if (stagger.cpu.apply(upcoming, cpuTo)) {
        motionFor.cpu.interrupt(cpuTo)
        cpuReaction = 1
      } else if (cpuCastDt > 0) {
        cpuPoseTime += cpuCastDt
        cpu.step(cpuCastDt)
      }
    }
    if (pendingHits.length) {
      const cpuHits = pendingHits.filter(hit => hit.target === 'cpu').length
      const strongest = Math.max(0, ...pendingHits.filter(hit => hit.target === 'player').map(hit => hit.damage))
      const damage = duel.hit(round, pendingHits, gameMs)
      pendingHits.length = 0
      if (damage.cpu > 0) {
        cpuGuard.hit(clock.cpuSeconds)
        cpuReaction = 1
        showDamage(damage.cpu, now, cpuHits)
      }
      if (damage.player > 0) {
        if (now - lastPlayerDamageAt > s.damageMergeMs) received = 0
        lastPlayerDamageAt = now
        received += damage.player
        playerDamageLabel.value = `−${Number(received.toFixed(1))}`
        playerDamageLabel.hidden = false
        playerDamageFor = s.damageVisibleMs / 1000
        redFor = .23
      }
      if (duel.active(round) && stagger.player.apply(strongest, clock.seconds)) {
        motionFor.player.interrupt(clock.seconds)
        breakInk(now)
        setLocked(true)
      }
      if (!duel.active(round)) {
        clock.finish()
        motionFor.player.reset()
        motionFor.cpu.reset()
        playerSpeed = cpuSpeed = gait = 0
        swayParchment(0, Infinity)
        stagger.player.reset()
        stagger.cpu.reset()
        input.reset()
        inkHeld = false
        feedbackUntil = 0
        justReason = ''
        stopCpu()
        clearEffects()
      }
    }
    const visualDt = Math.min(dt, .20)
    particles.step(visualDt)
    impacts.step(visualDt)
    visualNow += visualDt
    releaseKick *= Math.exp(-visualDt * 15)
    if (releaseKick < .001) releaseKick = 0
    const shake = reduced.matches ? 0 : (impacts.recoil + releaseKick) * 42
    const cameraEffect = shake ? `translate(${Math.sin(visualNow * 52) * shake}px, ${Math.cos(visualNow * 58) * shake * .46}px) scale(1.018)` : ''
    if (canvas.style.transform !== cameraEffect) canvas.style.transform = cameraEffect
    if (duelMode && (!fighting || !duel.active(round) || redFor > 0 || feedbackUntil > realAtFrame)) updateCamera(gameMs)
    playerFlash.hidden = redFor <= 0
    playerFlash.style.opacity = String(Math.min(1, redFor / .15))
    playerDamageLabel.hidden = playerDamageFor <= 0
    redFor = Math.max(0, redFor - visualDt)
    playerDamageFor = Math.max(0, playerDamageFor - elapsed)
    targetPulse = Math.max(0, targetPulse - dt * 2.6)
    let falling = false
    if (duelMode) {
      cpuReaction = Math.max(0, cpuReaction - dt * 3.5)
      const view = cpu.view
      wizard.casting(view, reduced.matches)
      cpuVisuals.update(view, wizard.root, camera)
      if (view.phase === 'charge' && view.sheet && view.analysis) {
        cpuFormation = view.sheet
        formSpells(view.sheet, view.analysis.magic.spells, cpuVisuals.center, cpuVisuals.width,
          view.sheet.width / view.sheet.height, 'cpu', view.analysis.shapes, view.progress, clock.cpuSeconds)
      } else if (cpuFormation) {
        removeFormation(cpuFormation)
        cpuFormation = undefined
      }
      updateTiming()
      if (arena.dataset.cpuPhase !== view.phase) arena.dataset.cpuPhase = view.phase
      falling = wizard.update(cpuPoseTime, visualDt, reduced.matches ? cpuReaction * .4 : cpuReaction, duel.state.hp.cpu === 0, reduced.matches, stride, gait, motionFor.cpu.view(clock.cpuSeconds).tilt)
    } else targetView.react(reduced.matches ? targetPulse * 0.45 : targetPulse, targetColor)
    if (fighting && duel.active(round)) {
      const pose = positions.pose
      for (const id of ['player', 'cpu'] as const) barrierVisuals.update(id, barriers.get(id, clock.seconds), pose, clock.seconds,
        reduced.matches, frameMs > 25 || renderRatio < requestedRatio)
    }
    renderer.render(scene, camera)
    frame = animations.length || formationCount || impacts.active || releaseKick || particles.active || targetPulse || cpuReaction || falling ||
      playerDamageFor || !playerDamageLabel.hidden || (duelMode && duel.state.phase === 'fighting')
      ? requestAnimationFrame(tick) : 0
  }

  function updateCamera(gameMs: number) {
    const tilt = reduced.matches ? 0 : motionFor.player.view(clock.seconds).tilt
    const glow = Math.max(0, (feedbackUntil - clock.view.realSeconds) / motion.just.feedback)
    const zoom = reduced.matches ? 0 : (4 * Math.abs(tilt) + 3 * glow)
    if (camera.fov !== 53 + zoom) {
      camera.fov = 53 + zoom
      camera.updateProjectionMatrix()
    }
    const shake = reduced.matches ? 0 : redFor * .13
    const { angle } = positions.pose
    const recoil = reduced.matches ? 0 : barrierVisuals.recoil(clock.seconds)
    camera.position.set(playerPosition.x + Math.sin(angle) * (1.46 + recoil),
      s.camera.y - .23 * Math.abs(tilt) + Math.cos(gameMs / 17) * shake * .45 + recoil * .29,
      playerPosition.z + Math.cos(angle) * (1.46 + recoil))
    camera.position.x += Math.sin(gameMs / 22) * shake
    camera.up.set(0, 1, 0)
    camera.lookAt(wizard.root.position.x, 1.28, wizard.root.position.z)
    if (tilt) camera.rotateZ(tilt * -.11)
    camera.updateMatrixWorld()
    camera.getWorldDirection(forward)
    dodgeFlash.hidden = glow === 0
    dodgeFlash.style.opacity = String(reduced.matches ? glow * .45 : glow)
    placeDamageLabel()
  }

  function animate(duration: number, step: Animation['step'], cleanup: () => void = () => {}, essential = false) {
    if (!essential && animations.length >= s.effectLimit) {
      cleanup()
      return false
    }
    animations.push({ age: 0, duration, step, cleanup })
    wake()
    return true
  }

  function emit(point: T.Vector3, element: Element, count: number, spread: number, lift: number,
    gravity: number, life: number, inward = false) {
    const factor = (reduced.matches ? .38 : 1) * (quality.level >= 2 ? 1 : tier().decoration)
    particles.burst(point, art.looks[element].color, Math.ceil(count * factor), spread, lift, gravity, life, inward, randomVfx)
  }

  function pulse(point: T.Vector3, element: Element, size: number, duration: number, inward = false, horizontal = false) {
    const material = art.looks[element].shell.clone()
    const ring = new T.Mesh(art.ring, material)
    ring.position.copy(point)
    ring.quaternion.copy(camera.quaternion)
    if (horizontal) ring.rotation.x = -Math.PI / 2
    ring.scale.setScalar(inward ? size : 0.08)
    scene.add(ring)
    animate(duration, age => {
      const t = age / duration
      ring.scale.setScalar(0.06 + size * (inward ? 1 - t : 1 - (1 - t) ** 2))
      material.opacity = 0.58 * (1 - t)
      if (inward) ring.rotation.z = age * 5.4
    }, () => {
      ring.removeFromParent()
      material.dispose()
    })
  }

  function effectsAt(spell: BasicMagic, point: T.Vector3, trigger: 'impact' | 'deployment', size: number, quiet = false) {
    const effects = spell.behavior?.effects.filter(effect => effect.trigger === trigger).map(effect => effect.kind) ?? []
    if (!spell.behavior && spell.form === 'burst') effects.push('blast')
    if (!spell.behavior && spell.form === 'vortex') effects.push('suction')
    if (effects.includes('blast')) {
      if (!quiet) pulse(point, spell.element, 0.75 + size * 0.9, 0.42)
      emit(point, spell.element, quiet ? 4 : 26, 3.0, 0.6, spell.element === 'fire' ? 0.3 : -3, 0.49)
    }
    if (effects.includes('suction')) {
      if (!quiet) pulse(point, spell.element, 1.22, 0.49, true, true)
      emit(point, spell.element, quiet ? 4 : 28, 2.7, 1.1, 0, 0.46, true)
    }
  }

  function profileFor(spell: BasicMagic, shapes: readonly Shape[]) {
    const existing = profiles.get(spell)
    if (existing) return existing
    const shape = shapes.find(item => item.id === spell.reason.markId)
    const created = visualProfile(spell, shape, Math.floor(randomVfx() * 2 ** 32))
    profiles.set(spell, created)
    return created
  }

  function impact(spell: BasicMagic, radius: number, point = target, visual?: VisualProfile) {
    const element = appearance(spell)
    targetPulse = 1
    targetColor = art.looks[element].color
    const now = duelMode ? clock.seconds * 1000 : performance.now()
    if (!duelMode) showDamage(spell.combat.perShotPower, now)
    if (now - (lastImpact.get(element) ?? -Infinity) < 45) {
      // A simultaneous volley shares one large flash at the same target.
      effectsAt(spell, point, 'impact', 0.34, true)
      return
    }
    lastImpact.set(element, now)
    const impactPoint = point.clone().add(new T.Vector3(0, 0, 0.08))
    const growth = Math.min(1.6, radius * 3 + spell.combat.attackRange)
    if (visual?.base) {
      // Pull the effect toward the viewer so the contact surface does not bury the first spray.
      work.subVectors(camera.position, impactPoint).normalize()
      impactPoint.addScaledVector(work, radius * .88)
      impacts.event('hit', visual, impactPoint, radius, tier(), reduced.matches, camera.position)
      if (visual.base === 'fire' && visual.power.strength > .10 && tier().decoration > .3) {
        const burst = dynamicArt.acquire(visual)
        burst.group.position.copy(impactPoint)
        scene.add(burst.group)
        animate(.25, age => {
          const t = age / .25
          burst.step(age, 1, radius * (1.52 + t * 2.45) * (1 - t) ** .65, quality.level, reduced.matches)
          burst.group.rotation.y = t * 1.7
        }, burst.dispose)
      }
      effectsAt(spell, impactPoint, 'impact', growth)
      return
    }
    const material = art.looks[element].shell.clone()
    const flash = new T.Mesh(element === 'earth' ? art.gem : art.sphere, material)
    flash.position.copy(impactPoint)
    flash.scale.setScalar(0.16)
    scene.add(flash)
    const flashTime = reduced.matches ? 0.13 : 0.22
    animate(flashTime, age => {
      const t = age / flashTime
      material.opacity = (reduced.matches ? 0.32 : 0.62) * (1 - t) ** 1.5
      const size = 0.16 + (0.25 + growth * 0.31) * (1 - (1 - t) ** 2)
      flash.scale.set(size, size * (element === 'wind' ? 0.65 : 1), size * 0.65)
    }, () => {
      flash.removeFromParent()
      material.dispose()
    })
    if (spell.fusion?.secondary) emit(impactPoint, accent(spell), 9, 1.8, 0.88, -1.6, 0.37)
    const stage = spell.evolution?.stage ?? 1
    if (stage > 1) {
      const waterOrEarth = spell.evolution?.baseElement === 'water' || spell.evolution?.baseElement === 'earth'
      emit(impactPoint, element, 14 + 6 * stage, 1.45 + stage * .46, waterOrEarth ? .85 : 1.25,
        waterOrEarth ? -3.6 : .15, .48)
      pulse(impactPoint, element, .48 + stage * .25, .40, false, waterOrEarth)
    } else switch (element) {
      case 'steam':
        emit(impactPoint, 'water', 10, 1.8, 0.9, -5, 0.39)
        emit(impactPoint, element, 18, 1.3, 1.4, 0, 0.53)
        break
      case 'sand':
        emit(impactPoint, element, 27, 2.05, 0.28, -2.4, 0.46)
        pulse(impactPoint, element, 0.8, 0.38, false, true)
        break
      default:
        emit(impactPoint, element, 18, 2.25, 0.75, -1.5, 0.39)
        pulse(impactPoint, element, 0.4 + growth * 0.4, 0.30)
        break
    }
    effectsAt(spell, impactPoint, 'impact', growth)
  }

  function wall(spell: BasicMagic, center: T.Vector3, caster: Fighter, shapes: readonly Shape[]) {
    const element = appearance(spell)
    if (duelMode) {
      barriers.deploy(caster, spell, clock.seconds)
      const barrier = barriers.get(caster, clock.seconds)
      if (!barrier) return
      const point = new T.Vector3().copy(barrierPose(barrier, positions.pose))
      effectsAt(spell, point, 'deployment', .5)
      barrierVisuals.deploy(barrier, positions.pose, clock.seconds, barrierOutline(spell, shapes))
      return
    }

    removeLabWall?.()
    const { width, height } = barrierDimensions(spell.barrierShape)
    const geometry = new T.PlaneGeometry(width, height)
    const material = art.looks[element].shell.clone()
    material.side = T.DoubleSide
    const shield = new T.Mesh(geometry, material)
    shield.position.copy(center).addScaledVector(forward, .52)
    shield.quaternion.copy(camera.quaternion)
    const outline = new T.EdgesGeometry(geometry)
    const edge = new T.LineSegments(outline, art.looks[element].filaments)
    shield.add(edge)
    scene.add(shield)
    effectsAt(spell, shield.position, 'deployment', .5)
    const duration = spell.combat.durationSeconds
    let active = true
    const cleanup = () => {
      if (!active) return
      active = false
      if (removeLabWall === cleanup) removeLabWall = undefined
      shield.removeFromParent()
      material.dispose()
      outline.dispose()
      geometry.dispose()
    }
    removeLabWall = cleanup
    animate(duration, age => {
      if (!active) return true
      const fade = Math.min(1, (duration - age) / combatSettings.barrier.fadeSeconds)
      shield.scale.setScalar(.08 + .92 * Math.min(1, age / .14) ** .7 * fade)
      material.opacity = .23 * fade
    }, cleanup)
    targetColor = art.looks[element].color
  }

  function showGuard(result: GuardResult, attack: Element) {
    barrierVisuals.guard(result, positions.pose, clock.seconds, attack, reduced.matches, frameMs > 25 || renderRatio < requestedRatio)
  }

  function fireShot(spell: BasicMagic, start: T.Vector3, radius: number, laser: boolean, caster: Fighter, visual: VisualProfile) {
    if (activeShots >= s.concurrentShots) return
    const round = duel.state.round
    if (duelMode && !duel.active(round)) return
    if (duelMode && caster === 'player') {
      cpuMovement.observe(clock.cpuSeconds)
      cpuGuard.observe(clock.cpuSeconds, spellAffinity(spell))
    }
    const element = appearance(spell)
    const behavior = spell.behavior
    const visualRadius = Math.min(.29, radius * (.76 + spell.combat.attackRange * .55))
    const penetration = behavior?.aids.includes('penetration')
    const targetId = opponentOf(caster)
    const now = { player: clock.seconds, cpu: clock.cpuSeconds }
    const blocked = (id: Fighter) => motionFor[id].view(now[id]).blocked || stagger[id].remaining(now[id]) > 0
    const current = currentAim(caster)
    const { curve, destination, homing, travel, correction, arrival } = shotFlight(spell, start, current, radius,
      duelMode ? { positions, caster, pinned: stagger.player.remaining(now.player) > 0 || stagger.cpu.remaining(now.cpu) > 0,
        speed: {
          player: blocked('player') ? 0 : observedSpeed.player,
          cpu: blocked('cpu') ? 0 : observedSpeed.cpu * clock.cpuRate / clock.view.rate,
        },
      } : undefined)
    const aim = createAim(destination, Boolean(homing) && !laser)
    if (duelMode) {
      const point = ({ x, y, z }: Point3) => `(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`
      lastAim = `${caster === 'player' ? '自分' : 'CPU'} ${spell.name} · 補正 ${correction.toFixed(2)} · 発射時の対象 ${point(current)} → 照準 ${point(destination)} · 推定 ${arrival.toFixed(2)}ゲーム秒`
    }
    const outbound = destination.clone().sub(curve.getPoint(0.94)).normalize().multiplyScalar(s.penetrationDistance)
    const blast = spell.form === 'burst' || behavior?.effects.some(effect => effect.kind === 'blast' && effect.trigger === 'impact')
    const blastRadius = blast ? spell.combat.attackRange : 0
    const contact = createGuardedContact(barriers, caster, spell, Boolean(penetration), blastRadius, guard => {
      if (guard.damage === 0) candidate = undefined
      showGuard(guard, element)
    })
    const inRound = () => duelMode && duel.active(round)

    let candidate: { roll: number; reason: string; origin: Point3 } | undefined
    let damaged = false, finishedOnBody = false
    function register(point: Point3, targets: Fighter[]) {
      if (contact.damage > 0) {
        damaged ||= targets.includes('player')
        for (const target of targets) pendingHits.push({ target, damage: contact.damage })
      }
      if (contact.damage > 0 && targets.length) {
        finishedOnBody = true
        impact(spell, visualRadius, new T.Vector3(point.x, point.y, point.z), visual)
      }
    }

    function avoided() {
      if (candidate && !damaged) awardDodge(candidate.roll, candidate.reason + '・無敵で回避')
      candidate = undefined
    }

    function sweep(a: Point3, b: Point3, radius: number, targets: HitTarget[], frame: ContactFrame,
      from: number, to: number, instant = false) {
      const fraction = (t: number) => T.MathUtils.lerp(from, to, t)
      return contact.sweep(a, b, radius, targets, frame, {
        pose: t => instant ? positions.pose : samplePose(fraction(t)),
        time: t => instant ? clock.seconds : T.MathUtils.lerp(combatFrom, combatTo, fraction(t)),
      })
    }

    function finish(point: Point3, targets: HitTarget[], immune: boolean, fraction = 1, instant = false) {
      const burst = contact.finish(point, targets, immune, instant ? positions.pose : samplePose(fraction),
        instant ? clock.seconds : T.MathUtils.lerp(combatFrom, combatTo, fraction))
      if (burst?.avoided) avoided()
      else if (burst) register(burst.point, burst.targets)
    }
    if (!visual.base) emit(start, element, laser ? 5 : 6, 1.13, 0.4, -1.6, 0.19)
    if (laser) {
      const points = Array.from({ length: 21 }, (_, i) => flightPoint(curve, i / 20, radius))
      if (penetration) {
        const behind = destination.clone().add(outbound)
        behind.y = Math.max(s.floorClearance + radius, behind.y)
        points.push(behind)
      }
      const beamRadius = .037 + visualRadius * .23
      let beamImpact: Point3 | undefined
      if (inRound()) {
        for (let i = 1; i < points.length; i++) {
          const results = sweep(points[i - 1], points[i], beamRadius, hitTargets[targetId],
            { immune: () => motionFor[targetId].invulnerable(targetId === 'player' ? clock.seconds : clock.cpuSeconds) }, 1, 1, true)
          for (const result of results) {
            if ('avoided' in result && result.avoided) continue
            beamImpact ??= result.point
            if (!('shielded' in result)) register(result.point, result.targets)
            if (result.stop) points.splice(i, points.length - i, new T.Vector3(result.point.x, result.point.y, result.point.z))
          }
        }
        finish(points.at(-1)!, hitTargets[targetId], motionFor[targetId].invulnerable(targetId === 'player' ? clock.seconds : clock.cpuSeconds), 1, true)
      }
      const duration = spell.combat.durationSeconds
      const geometry = new T.TubeGeometry(new T.CatmullRomCurve3(points), 24, beamRadius, 6, false)
      const material = art.looks[element].shell.clone()
      material.opacity = 0.95
      const beam = new T.Mesh(geometry, material)
      const source = visual.base ? dynamicArt.acquire(visual) : undefined
      if (source) {
        source.group.position.copy(start)
        work.subVectors(points[1] ?? destination, start).normalize()
        source.group.quaternion.setFromUnitVectors(modelForward, work)
        source.step(0, 1, visualRadius * .75, quality.level, reduced.matches)
        beam.add(source.group)
      }
      const thread = new T.Line(new T.BufferGeometry().setFromPoints(points), art.looks[accent(spell)].filaments)
      beam.add(thread)
      const marker = penetration && (!duelMode || beamImpact) ? new T.Mesh(art.gem, art.looks[element].core) : undefined
      const markerStart = beamImpact ? new T.Vector3(beamImpact.x, beamImpact.y, beamImpact.z) : destination
      if (marker) {
        marker.position.copy(markerStart)
        marker.scale.setScalar(visualRadius * 0.62)
        beam.add(marker)
      }
      scene.add(beam)
      activeShots++
      animate(duration, age => {
        material.opacity = 0.92 * (1 - age / duration) ** 0.65
        thread.visible = age < duration * 0.73
        source?.step(age, Math.max(0, 1 - age / duration), visualRadius * .75, quality.level, reduced.matches)
        if (source) source.group.visible = age < duration * .74
        if (marker) {
          marker.position.copy(markerStart).addScaledVector(outbound, age / duration)
          marker.position.y = Math.max(s.floorClearance + radius, marker.position.y)
          marker.scale.setScalar(visualRadius * 0.62 * (1 - age / duration))
        }
      }, () => {
        beam.removeFromParent()
        geometry.dispose()
        thread.geometry.dispose()
        material.dispose()
        source?.dispose()
        activeShots--
      }, true)
      if (!duelMode) impact(spell, visualRadius, target, visual)
      else if (visual.base && !beamImpact) impacts.event('fade', visual, points.at(-1)!, visualRadius, tier(), reduced.matches, camera.position)
      return
    }

    const stage = spell.evolution?.stage ?? 1
    const base = spell.evolution?.baseElement ?? element
    const dynamic = visual.base ? dynamicArt.acquire(visual) : undefined
    const legacy = dynamic ? undefined : art.projectile(element, activeShots < 12 && frameMs < 26 && !reduced.matches, spell.evolution)
    const group = dynamic?.group ?? legacy!.group
    if (dynamic) dynamic.step(0, 1, visualRadius, quality.level, reduced.matches)
    else group.scale.setScalar(visualRadius)
    group.position.copy(start)
    scene.add(group)
    const after = penetration ? 0.22 : 0
    const trail = dynamic && visual.base !== 'earth' ? dynamicTrail(visual) : undefined
    const tailPoints = legacy ? new T.BufferAttribute(new Float32Array(27), 3).setUsage(T.DynamicDrawUsage) : undefined
    const tail = tailPoints ? new T.Line(new T.BufferGeometry().setAttribute('position', tailPoints), art.looks[accent(spell)].filaments) : undefined
    if (tail) {
      tail.frustumCulled = false
      scene.add(tail)
    }
    const lastDirection = new T.Vector3(0, 0, -1)
    let trailAim: Point3
    const trailSample = (at: number, out: T.Vector3) => positionAt(at, out, trailAim)
    let hit = false, nextSpark = 0, previousAge = 0
    const lastPoint = start.clone()
    const sample = start.clone()
    activeShots++
    const lifetime = Math.min(travel + after, spell.combat.durationSeconds)
    function positionAt(seconds: number, v: T.Vector3, liveAim: Point3) {
      if (seconds <= travel) flightPoint(curve, seconds / travel, radius, v)
      else v.copy(destination).addScaledVector(outbound, (seconds - travel) / after)
      aim.steer(v, seconds / travel, liveAim)
      v.y = Math.max(s.floorClearance + radius, v.y)
      return v
    }
    function forecast(old: HitTarget, roll: number) {
      if (!contact.canHit('player')) return
      const origin = old.spheres[0]
      const forecastAge = Math.min(lifetime, previousAge + Math.max(0, clock.seconds - combatTo))
      const reason = forecastImpact(age => positionAt(age, new T.Vector3(), origin),
        forecastAge, lifetime, motion.just.forecast, radius, blastRadius, old)
      if (reason) candidate = { roll, reason, origin }
    }
    if (caster === 'cpu') forecasts.add(forecast)
    animate(lifetime, (age, dt) => {
      const liveAim = currentAim(caster)
      if (inRound()) {
        // Sweep the curve and interpolate the moving target over the same time interval.
        const steps = Math.max(1, Math.ceil((age - previousAge) / .016))
        let from = targetsAt(targetId, 0)
        let previousFraction = 0
        const fractionFor = (seconds: number) => dt ? Math.min(1, (seconds - previousAge) / dt) : 1
        const immune = (fraction: number) => motionFor[targetId].invulnerable(targetId === 'player'
          ? T.MathUtils.lerp(combatFrom, combatTo, fraction) : T.MathUtils.lerp(cpuFrom, cpuTo, fraction))
        for (let i = 1; i <= steps; i++) {
          const seconds = T.MathUtils.lerp(previousAge, age, i / steps)
          const fraction = fractionFor(seconds)
          const targets = targetsAt(targetId, fraction)
          const pose = homing ? samplePose(fraction) : null
          const aimAt = pose && targetId === 'cpu' ? { ...pose.cpu, y: pose.cpu.y + 1.18 } : pose?.player ?? liveAim
          positionAt(seconds, sample, aimAt)
          for (const result of sweep(lastPoint, sample, radius, targets, {
            previous: from[0].spheres,
            immune: t => immune(T.MathUtils.lerp(previousFraction, fraction, t)),
            at: t => targetsAt(targetId, T.MathUtils.lerp(previousFraction, fraction, t)),
          }, previousFraction, fraction)) {
            if ('shielded' in result) return true
            if (result.avoided) avoided()
            else register(result.point, result.targets)
            if (result.stop) return true
          }
          lastPoint.copy(sample)
          from = targets
          previousFraction = fraction
        }
        if (age >= lifetime) {
          finish(lastPoint, from, immune(previousFraction), previousFraction)
          const end = from[0].spheres[0]
          if (candidate && !damaged && Math.hypot(end.x - candidate.origin.x, end.z - candidate.origin.z) > .02) {
            awardDodge(candidate.roll, candidate.reason + '・軌道から離脱')
          }
        }
      }
      previousAge = age
      positionAt(age, group.position, liveAim)
      if (age < travel) {
        positionAt(Math.min(travel, age + 0.025), work, liveAim)
        if (work.distanceToSquared(group.position) > 0.0001) {
          // Model fronts point down local -Z; rotate without allocating a matrix.
          work.sub(group.position).normalize()
          lastDirection.copy(work)
          group.quaternion.setFromUnitVectors(modelForward, work)
        }
      }
      if (dynamic) {
        dynamic.step(age, 1, visualRadius, quality.level, reduced.matches)
        trailAim = liveAim
        trail?.step(age, visualRadius, camera, trailSample)
      }
      if (legacy && tailPoints) {
        const spin = base === 'earth' ? 7.5 : base === 'wind' ? 4.2 + (stage - 1) * 5.1 : 4.2 + (stage - 1) * 2.2
        legacy.parts.rotateZ(dt * (reduced.matches && stage > 1 ? 4.2 : spin))
        if (base === 'fire') legacy.parts.scale.setScalar(0.98 + Math.sin(age * (stage === 3 ? 45 : 59)) * 0.11)
        if (base === 'water') legacy.parts.scale.set(1 + Math.sin(age * 28) * 0.09, 1, 1.14)
        for (let i = 0; i < tailPoints.count; i++) {
          positionAt(Math.max(0, age - i * 0.015), work, liveAim)
          tailPoints.setXYZ(i, work.x, work.y, work.z)
        }
        tailPoints.needsUpdate = true
      }
      if (age >= nextSpark) {
        const interval = reduced.matches ? .15 : .041 + .079 * (1 - tier().decoration)
        nextSpark = age + (dynamic ? interval : frameMs > 25 ? .115 : .046)
        if (dynamic && !reduced.matches) impacts.flight(visual, group.position, lastDirection, visualRadius, age, tier())
        if (!dynamic) {
          const mist = element === 'steam' || element === 'sand'
          const spray = stage > 1 || mist
          emit(group.position, accent(spell), stage > 1 ? stage * 2 : mist ? 4 : 2, spray ? 0.62 : 0.37,
            base === 'fire' ? 0.44 : spray ? 0.22 : 0.03, base === 'water' && stage > 1 ? -3.4 : -0.75, spray ? 0.36 : 0.21)
        }
      }
      if (!duelMode && !hit && age >= travel) {
        hit = true
        impact(spell, visualRadius, target, visual)
      }
      if (dynamic && age >= lifetime && !finishedOnBody && (duelMode || !hit)) {
        impacts.event('fade', visual, group.position, visualRadius, tier(), reduced.matches, camera.position)
      }
    }, () => {
      forecasts.delete(forecast)
      group.removeFromParent()
      dynamic?.dispose()
      trail?.dispose()
      tail?.removeFromParent()
      tail?.geometry.dispose()
      activeShots--
    }, true)
  }
  const modelForward = new T.Vector3(0, 0, -1)

  function observeCast() {
    if (duelMode && duel.state.phase === 'fighting' && !document.hidden) {
      cpuMovement.observe(clock.cpuSeconds)
      cpuGuard.observe(clock.cpuSeconds)
    }
  }

  function cast(cast: Cast, arrival: PaperArrival) {
    if (document.hidden || duelMode && (locked || duel.state.phase !== 'fighting')) return false
    const spells = cast.analysis?.magic.spells.filter(spell => spell.combat.activation.success) ?? []
    if (!spells.length) return false
    if (duelMode && !duel.cast(duel.state.round)) return false
    const { width, center } = paperAnchor(arrival)
    removeFormation(arrival.sheet)
    launchSpells(spells, center, width, arrival.aspect, 'player', cast.analysis?.shapes ?? [])
    const strength = castStrength(cast)
    const first = spells[0].element
    if (!profileFor(spells[0], cast.analysis?.shapes ?? []).base || spells[0].combat.delivery === 'barrier') {
      emit(center, first, Math.round(6 + strength * 16), .32 + strength * .44, .38, -1.8, .24)
    }
    if (!reduced.matches) {
      const strongest = spells.reduce((top, spell) => Math.max(top, visualPower(spell.combat.perShotPower).recoil), 0)
      releaseKick = Math.max(releaseKick, strongest * .58)
    }
    return true
  }

  function paperAnchor(arrival: PaperArrival) {
    const width = Math.max(0.48, Math.min(1.38, arrival.width * camera.aspect * 4.7 * Math.tan(T.MathUtils.degToRad(camera.fov / 2))))
    const offset = new T.Vector3(arrival.x * 2 - 1, 1 - arrival.y * 2, 0.32).unproject(camera)
      .sub(camera.position).normalize()
    return { width, center: camera.position.clone().addScaledVector(offset, 2.35 / Math.max(0.2, forward.dot(offset))) }
  }

  function visitShots(spells: readonly BasicMagic[], center: T.Vector3, width: number, aspect: number,
    yaw: number, visit: (spell: BasicMagic, origin: T.Vector3, radius: number, index: number) => void) {
    const volleys = spells.slice(0, s.concurrentShots).flatMap(spell => {
      if (spell.combat.delivery === 'barrier' || !spell.combat.activation.success) return []
      const behavior = spell.behavior
      return [{
        spell,
        origin: spell.launch ? spellOrigin(center, spell.launch.position, width, aspect, yaw) : center,
        shots: behavior?.shots ?? [{ position: { x: 0, y: 0 }, relativeSize: null }],
        scale: (1 + (behavior?.outer.circleLayers ?? 0) * .17) *
          (1 + ((spell.evolution?.stage ?? 1) - 1) * .18) * (spell.launch?.sizeScale ?? 1),
      }]
    })
    const waves = Math.min(s.shotLimit, volleys.reduce((max, volley) => Math.max(max, volley.shots.length), 0))
    for (let i = 0; i < waves; i++) {
      for (const { spell, origin, shots, scale } of volleys) {
        const shot = shots[i]
        if (!shot) continue
        const radius = Math.min(.29, (shot.relativeSize === null ? .19 : .105 + shot.relativeSize * .29) * scale)
        visit(spell, shotOrigin(origin, shot.position, width, radius, yaw), radius, i)
      }
    }
  }

  function removeFormation(sheet: Sheet) {
    const entries = formations.get(sheet)
    if (!entries) return
    for (const { visual } of entries) visual.dispose()
    formationCount -= entries.length
    formations.delete(sheet)
  }

  function formSpells(sheet: Sheet, spells: readonly BasicMagic[], center: T.Vector3, width: number, aspect: number,
    caster: Fighter, shapes: readonly Shape[], progress: number, age: number) {
    const yaw = duelMode ? positions.pose.angle : 0
    let entries = formations.get(sheet)
    if (!entries) {
      const next: Formation[] = []
      visitShots(spells, center, width, aspect, yaw, (spell, origin, radius, index) => {
        if (formationCount >= vfxSettings.formations) return
        const profile = profileFor(spell, shapes)
        if (!profile.base) return
        const visual = dynamicArt.acquire({ ...profile, seed: (profile.seed + index * 761) >>> 0 })
        const offset = origin.sub(center).applyAxisAngle(formationAxis, -yaw)
        next.push({ visual, radius, offset })
        scene.add(visual.group)
        formationCount++
      })
      entries = next
      formations.set(sheet, entries)
    }
    for (const { visual, radius, offset } of entries) {
      const { group } = visual
      group.position.copy(offset).applyAxisAngle(formationAxis, yaw).add(center)
      formationDirection.subVectors(currentAim(caster), group.position).normalize()
      group.quaternion.setFromUnitVectors(modelForward, formationDirection)
      visual.step(age, progress, radius * .90, quality.level, reduced.matches)
    }
    if (entries.length) wake()
  }

  function formCast(cast: Cast, arrival: PaperArrival, progress: number, age: number) {
    if (!cast.analysis || document.hidden || duelMode && duel.state.phase !== 'fighting') return
    const { width, center } = paperAnchor(arrival)
    formSpells(arrival.sheet, cast.analysis.magic.spells, center, width, arrival.aspect, 'player', cast.analysis.shapes, progress, age)
  }

  function launchSpells(spells: BasicMagic[], center: T.Vector3, width: number, aspect: number, caster: Fighter, shapes: readonly Shape[]) {
    const yaw = duelMode ? positions.pose.angle : 0
    for (const spell of spells.slice(0, s.concurrentShots)) {
      if (spell.combat.delivery === 'barrier') {
        wall(spell, spell.launch ? spellOrigin(center, spell.launch.position, width, aspect, yaw) : center, caster, shapes)
      }
    }
    visitShots(spells, center, width, aspect, yaw, (spell, origin, radius, index) => {
      const profile = profileFor(spell, shapes)
      fireShot(spell, origin, radius, spell.combat.delivery === 'laser', caster,
        { ...profile, seed: (profile.seed + index * 761) >>> 0 })
    })
  }

  function stopCpu() {
    cpu.stop()
    cpuWorker?.terminate()
    cpuWorker = undefined
    cpuRequest = undefined
    cpuVisuals.reset()
  }

  function startCpu() {
    cpu.start(duel.state.round)
    try {
      const worker = new Worker(new URL('./recognition/worker.ts', import.meta.url), { type: 'module' })
      cpuWorker = worker
      worker.onmessage = ({ data }: MessageEvent<AnalysisResult>) => {
        if (cpuWorker !== worker || cpuRequest !== data.revision) return
        cpuRequest = undefined
        cpu.receive(data.revision, data)
      }
      worker.onerror = () => {
        if (cpuWorker !== worker) return
        worker.terminate()
        cpuWorker = undefined
        if (cpuRequest !== undefined) cpu.receive(cpuRequest, null)
        cpuRequest = undefined
      }
    } catch {
      // A blocked analysis worker produces a failed cast, never a forced spell.
      cpuWorker = undefined
    }
  }

  function clearEffects() {
    for (const effect of animations.splice(0)) effect.cleanup()
    pendingHits.length = 0
    barriers.clear()
    barrierVisuals.clear()
    cpuGuard.reset()
    releaseKick = 0
    visualNow = 0
    canvas.style.transform = ''
    impacts.clear()
    for (const sheet of formations.keys()) removeFormation(sheet)
    cpuFormation = undefined
    forecasts.clear()
    hitTargets.cpu = hitTargets.player = []
    particles.clear()
  }

  function placeDamageLabel() {
    const anchor = currentAim().clone()
    anchor.y += duelMode ? 1.07 : .62
    anchor.project(camera)
    damageLabel.style.left = `${(anchor.x + 1) * 50}%`
    damageLabel.style.top = `${(1 - anchor.y) * 50}%`
  }

  function setMode(nextDuelMode: boolean) {
    cancelAnimationFrame(frame)
    frame = 0
    stopCpu()
    clearEffects()
    clock.reset(nextDuelMode && !document.hidden ? performance.now() : undefined)
    targetPulse = cpuReaction = 0
    playerDamageFor = redFor = received = 0
    lastPlayerDamageAt = -Infinity
    playerDamageLabel.hidden = playerFlash.hidden = true
    playerDamageLabel.value = ''
    delete canvas.parentElement!.dataset.cpuPhase
    lastImpact.clear()
    lastDamageAt = -Infinity
    clearTimeout(damageTimeout)
    damageLabel.hidden = true
    damageLabel.value = ''
    duelMode = nextDuelMode
    input.reset()
    positions.reset()
    observedSpeed.player = observedSpeed.cpu = 0
    lastAim = ''
    motionFor.player.reset()
    motionFor.cpu.reset()
    cpuMovement.reset()
    playerSpeed = cpuSpeed = stride = gait = cpuFrom = cpuTo = cpuCastDt = 0
    samplePose = () => positions.pose
    swayParchment(0, Infinity)
    stagger.cpu.reset()
    stagger.player.reset()
    realAtFrame = cpuAtFrame = cpuPoseTime = combatFrom = combatTo = feedbackUntil = rollNumber = rewardedRoll = 0
    inkHeld = false
    justReason = ''
    setLocked(false)
    arena.classList.toggle('is-dueling', duelMode)
    movementDebug.hidden = !duelMode
    dodgeFlash.hidden = true
    const pose = positions.pose
    playerPosition.copy(pose.player)
    wizard.root.position.copy(pose.cpu)
    wizard.root.rotation.y = pose.angle
    if (duelMode) updateCamera(0)
    else {
      camera.fov = 53
      camera.updateProjectionMatrix()
      camera.position.set(s.camera.x, s.camera.y, s.camera.z)
      camera.lookAt(0, 1.28, -7.4)
      camera.updateMatrixWorld()
      camera.getWorldDirection(forward)
    }
    timing.hidden = !duelMode
    slowTint.hidden = !duelMode
    updateTiming()
    targetView.show(!duelMode)
    targetView.react(0, targetColor)
    wizard.reset()
    wizard.root.visible = duelMode
    placeDamageLabel()
    renderer.render(scene, camera)
    if (duelMode) {
      startCpu()
      wake()
    }
  }

  function qualityRatio() { return Math.min(1.6, requestedRatio * tier().ratio) }
  function applyQuality() {
    renderRatio = qualityRatio()
    if (renderer.getPixelRatio() !== renderRatio) renderer.setPixelRatio(renderRatio)
    arena.dataset.graphicsLevel = String(quality.level)
  }

  function resize(width: number, height: number, pixelRatio: number) {
    requestedRatio = Math.min(pixelRatio, 1.45)
    applyQuality()
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    placeDamageLabel()
    renderer.render(scene, camera)
  }
  document.addEventListener('visibilitychange', () => {
    quality.resetSample()
    if (!duelMode) {
      if (!document.hidden && (animations.length || formationCount || impacts.active || particles.active)) wake()
      return
    }
    if (document.hidden) {
      const now = performance.now()
      if (inkHeld && acceptsInk(true)) breakInk(now)
      clock.suspend(duel.state.phase === 'fighting' ? now : undefined)
      cancelAnimationFrame(frame)
      frame = 0
    } else {
      clock.resume(performance.now())
      wake()
    }
  })

  window.addEventListener('blur', () => {
    if (acceptsInk() && inkHeld) breakInk(performance.now())
  })
  function acceptsInk(allowHidden = false) {
    return duelMode && duel.state.phase === 'fighting' && (allowHidden || !document.hidden)
  }
  const inkActivity: InkActivity = {
    start(event) {
      if (acceptsInk() && !locked) {
        inkHeld = true
        clock.inkStart(event.timeStamp, event.clientX, event.clientY)
      }
    },
    move(event) {
      if (inkHeld && acceptsInk()) clock.inkMove(event.timeStamp, event.clientX, event.clientY)
    },
    end(event) {
      if (inkHeld && acceptsInk()) clock.inkEnd(event.timeStamp)
      inkHeld = false
    },
  }
  return {
    resize, cast, setMode, inkActivity, updateTiming, observeCast, formCast, removeFormation,
    get gameMs() { return clock.seconds * 1000 },
    releaseDrawing() {
      if (acceptsInk()) breakInk(performance.now())
    },
  }
}
