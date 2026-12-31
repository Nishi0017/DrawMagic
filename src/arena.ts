import * as T from 'three'
import type { Cast } from './magic/analysis-queue.ts'
import type { BasicMagic } from './magic/generate.ts'
import type { Element } from './magic/definitions.ts'
import { paintInk } from './parchment/paint.ts'
import { buildField } from './casting/field.ts'
import { createParticles } from './casting/particles.ts'
import { createVisuals } from './casting/visuals.ts'
import { flightPoint, makeFlight, shotOrigin, spellOrigin } from './casting/trajectory.ts'
import { palette, rangeSettings as s } from './casting/settings.ts'
import { createAim, createContact, type HitTarget, type Point3 } from './duel/collision.ts'
import { opponentOf, type createDuel, type DuelHit, type Fighter } from './duel/state.ts'
import { createCpu } from './duel/cpu.ts'
import { createCpuVisuals } from './duel/cpu-visuals.ts'
import { createDuelClock } from './duel/clock.ts'
import type { InkActivity } from './parchment/input.ts'
import type { AnalysisResult } from './recognition/protocol.ts'
import { createWizard } from './duel/wizard.ts'
import type { PaperArrival } from './casting/sync.ts'

const appearance = (spell: BasicMagic) => spell.fusion?.primary ?? spell.element
const accent = (spell: BasicMagic) => spell.fusion?.secondary ?? spell.element
const timingLabels = { drawing: '描画中', grace: '猶予中', recovering: '回復中', normal: '通常状態' }

interface Animation {
  age: number
  duration: number
  step: (age: number, dt: number) => boolean | void
  cleanup: () => void
}

export function createArena(canvas: HTMLCanvasElement, damageLabel: HTMLOutputElement, duel: ReturnType<typeof createDuel>) {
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
  const waitingCasts: { cast: Cast; arrival: PaperArrival }[] = []
  const cpuVisuals = createCpuVisuals(scene)
  const playerPosition = new T.Vector3(s.camera.x, 1.52, s.camera.z - 1.46)
  const hitTargets: Record<Fighter, HitTarget[]> = { cpu: [], player: [] }
  const playerDamageLabel = canvas.parentElement!.querySelector<HTMLOutputElement>('#player-damage')!
  const playerFlash = canvas.parentElement!.querySelector<HTMLElement>('#player-hit')!
  let cpuWorker: Worker | undefined
  let cpuRequest: number | undefined
  let playerDamageFor = 0, redFor = 0, received = 0, lastPlayerDamageAt = -Infinity
  const pendingHits: DuelHit[] = []
  const currentAim = (caster: Fighter = 'player') => !duelMode ? target : caster === 'cpu' ? playerPosition : wizard.aim()
  const cpu = createCpu(request => {
    cpuRequest = request.revision
    if (cpuWorker) cpuWorker.postMessage(request)
    else cpu.receive(request.revision, null)
  }, (sheet, result, round) => {
    if (!duel.active(round) || !duelMode || !duel.cast(round, 'cpu')) return
    const spells = result.magic.spells.filter(spell => spell.combat.activation.success)
    if (!spells.length) return
    const center = cpuVisuals.center
    const element = appearance(spells[0])
    emit(center, element, 17, 1.3, .45, -.8, .32)
    pulse(center, element, .95, .25)
    launchSpells(spells, center, cpuVisuals.width, sheet.width / sheet.height, 'cpu')
  })
  const particles = createParticles(scene)
  const art = createVisuals()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const animations: Animation[] = []
  let frame = 0, previous = 0, activeShots = 0, activeSigils = 0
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
    if (!frame && (!duelMode || !document.hidden)) {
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
  }

  function tick(now: number) {
    if (duelMode && document.hidden) {
      frame = 0
      clock.suspend()
      return
    }
    const elapsed = Math.max(0, (now - previous) / 1000)
    const round = duel.state.round
    const fighting = duelMode && duel.active(round)
    const dt = fighting ? clock.tick(now) : Math.min(.20, elapsed)
    const gameMs = clock.seconds * 1000
    frameMs += (Math.min(80, elapsed * 1000) - frameMs) * 0.075
    previous = now
    if (frameMs > 31 && renderRatio > requestedRatio * 0.72) {
      renderRatio = requestedRatio * 0.72
      renderer.setPixelRatio(renderRatio)
    }
    hitTargets.cpu = fighting ? [{ id: 'cpu', spheres: wizard.hitSpheres() }] : []
    hitTargets.player = fighting ? [{ id: 'player', spheres: [
      { x: playerPosition.x, y: playerPosition.y, z: playerPosition.z, radius: .54 },
      { x: playerPosition.x, y: playerPosition.y - .65, z: playerPosition.z, radius: .47 },
    ] }] : []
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
      cpu.step(dt)
      for (const entry of waitingCasts.splice(0)) cast(entry.cast, entry.arrival)
    }
    if (pendingHits.length) {
      const cpuHits = pendingHits.filter(hit => hit.target === 'cpu').length
      const damage = duel.hit(round, pendingHits, gameMs)
      pendingHits.length = 0
      if (damage.cpu > 0) {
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
      if (!duel.active(round)) {
        clock.finish()
        stopCpu()
        clearEffects()
      }
    }
    const visualDt = Math.min(dt, .20)
    particles.step(visualDt)
    const shake = reduced.matches ? 0 : redFor * .18
    if (shake) {
      camera.position.x = s.camera.x + Math.sin(gameMs / 22) * shake
      camera.position.y = s.camera.y + Math.cos(gameMs / 17) * shake * .45
    }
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
      updateTiming()
      if (arena.dataset.cpuPhase !== view.phase) arena.dataset.cpuPhase = view.phase
      falling = wizard.update(clock.seconds, visualDt, reduced.matches ? cpuReaction * .4 : cpuReaction, duel.state.hp.cpu === 0, reduced.matches)
    } else targetView.react(reduced.matches ? targetPulse * 0.45 : targetPulse, targetColor)
    renderer.render(scene, camera)
    if (shake) {
      camera.position.set(s.camera.x, s.camera.y, s.camera.z)
      camera.updateMatrixWorld()
    }
    frame = animations.length || particles.active || targetPulse || cpuReaction || falling ||
      playerDamageFor || !playerDamageLabel.hidden || (duelMode && duel.state.phase === 'fighting')
      ? requestAnimationFrame(tick) : 0
  }

  function animate(duration: number, step: Animation['step'], cleanup: () => void = () => {}) {
    if (animations.length >= s.effectLimit) {
      cleanup()
      return false
    }
    animations.push({ age: 0, duration, step, cleanup })
    wake()
    return true
  }

  function emit(point: T.Vector3, element: Element, count: number, spread: number, lift: number,
    gravity: number, life: number, inward = false) {
    const factor = reduced.matches ? 0.38 : frameMs > 25 ? 0.46 : 1
    particles.burst(point, art.looks[element].color, Math.ceil(count * factor), spread, lift, gravity, life, inward)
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

  function impact(spell: BasicMagic, radius: number, point = target) {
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
      case 'fire':
        emit(impactPoint, 'fire', 24, 2.65, 1.65, 0.8, 0.42)
        pulse(impactPoint, 'fire', 0.55 + growth * 0.94, 0.34)
        break
      case 'water':
        emit(impactPoint, 'water', 21, 2.2, 1.15, -7.4, 0.45)
        pulse(impactPoint, 'water', 0.68 + growth * 0.64, 0.40, false, true)
        break
      case 'wind':
        emit(impactPoint, 'wind', 14, 3.2, 0.18, 0, 0.26)
        pulse(impactPoint, 'wind', 0.75 + growth * 0.91, 0.38)
        break
      case 'earth':
        emit(impactPoint, 'earth', 18, 2.1, 1.75, -8.2, 0.48)
        for (let i = 0; i < 4 && frameMs < 26 && !reduced.matches; i++) {
          const rock = new T.Mesh(art.gem, art.looks.earth.rock)
          rock.scale.setScalar(0.07 + i * 0.021)
          const vector = new T.Vector3(Math.cos(i * 1.8) * 2, 2.2 + i * 0.26, Math.sin(i * 1.8) * 1.6)
          scene.add(rock)
          animate(0.47, age => {
            rock.position.copy(impactPoint).addScaledVector(vector, age)
            rock.position.y = Math.max(0.08, rock.position.y - age * age * 6)
            rock.rotation.set(age * 8, age * 6 + i, age * 9)
          }, () => rock.removeFromParent())
        }
        break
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

  function wall(spell: BasicMagic, center: T.Vector3) {
    const element = appearance(spell)
    const color = art.looks[element].color
    const geometry = new T.CircleGeometry(0.92, 6)
    const material = art.looks[element].shell.clone()
    material.side = T.DoubleSide
    const shield = new T.Mesh(geometry, material)
    shield.position.copy(center).addScaledVector(forward, 0.52)
    shield.quaternion.copy(camera.quaternion)
    const edge = new T.Mesh(art.ring, art.looks[accent(spell)].core)
    edge.scale.setScalar(0.96)
    shield.add(edge)
    scene.add(shield)
    effectsAt(spell, shield.position, 'deployment', 0.5)
    const duration = spell.combat.durationSeconds
    const scale = Math.min(1.4, .62 + spell.combat.attackRange * .54)
    emit(shield.position, element, 16, 2.1, 0.35, 0, 0.32)
    animate(duration, age => {
      const enter = Math.min(1, age / 0.14)
      const fade = Math.min(1, (duration - age) / 0.28)
      shield.scale.setScalar(scale * (0.08 + 0.92 * (1 - (1 - enter) ** 2)))
      material.opacity = 0.23 * fade
      edge.scale.setScalar(0.96 * (0.72 + 0.28 * fade))
      edge.rotation.z = age * 1.8
    }, () => {
      shield.removeFromParent()
      material.dispose()
      geometry.dispose()
    })
    targetColor = color
  }

  function fireShot(spell: BasicMagic, start: T.Vector3, radius: number, laser: boolean, caster: Fighter) {
    if (activeShots >= s.concurrentShots || animations.length >= s.effectLimit) return
    const round = duel.state.round
    if (duelMode && !duel.active(round)) return
    const element = appearance(spell)
    const behavior = spell.behavior
    const visualRadius = Math.min(.29, radius * (.76 + spell.combat.attackRange * .55))
    const penetration = behavior?.aids.includes('penetration')
    const homing = behavior?.aids.includes('homing') ? behavior.homingTrajectory : null
    const targetId = opponentOf(caster)
    const aim = createAim(currentAim(caster), Boolean(homing) && !laser)
    const destination = new T.Vector3(aim.snapshot.x, aim.snapshot.y, aim.snapshot.z)
    const curve = makeFlight(start, destination, behavior?.trajectory ?? homing, homing, radius)
    const outbound = destination.clone().sub(curve.getPoint(0.94)).normalize().multiplyScalar(s.penetrationDistance)
    const blast = spell.form === 'burst' || behavior?.effects.some(effect => effect.kind === 'blast' && effect.trigger === 'impact')
    const contact = createContact(Boolean(penetration), blast ? spell.combat.attackRange : 0)
    const inRound = () => duelMode && duel.active(round)

    function register(point: Point3, targets: Fighter[]) {
      for (const target of targets) pendingHits.push({ target, damage: spell.combat.perShotPower })
      impact(spell, visualRadius, new T.Vector3(point.x, point.y, point.z))
    }

    function finish(point: Point3) {
      const burst = contact.finish(point, hitTargets[targetId])
      if (burst) register(burst.point, burst.targets)
    }
    emit(start, element, laser ? 5 : 6, 1.13, 0.4, -1.6, 0.19)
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
          const results = contact.sweep(points[i - 1], points[i], beamRadius, hitTargets[targetId])
          for (const result of results) {
            beamImpact ??= result.point
            register(result.point, result.targets)
            if (result.stop) points.splice(i, points.length - i, new T.Vector3(result.point.x, result.point.y, result.point.z))
          }
        }
        finish(points.at(-1)!)
      }
      const duration = spell.combat.durationSeconds
      const geometry = new T.TubeGeometry(new T.CatmullRomCurve3(points), 24, beamRadius, 6, false)
      const material = art.looks[element].shell.clone()
      material.opacity = 0.95
      const beam = new T.Mesh(geometry, material)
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
        activeShots--
      })
      if (!duelMode) impact(spell, visualRadius)
      return
    }

    const stage = spell.evolution?.stage ?? 1
    const base = spell.evolution?.baseElement ?? element
    const { group, parts } = art.projectile(element, activeShots < 12 && frameMs < 26 && !reduced.matches, spell.evolution)
    group.scale.setScalar(visualRadius)
    group.position.copy(start)
    scene.add(group)
    const travel = curve.getLength() / spell.combat.projectileSpeed!
    const after = penetration ? 0.22 : 0
    const tailGeometry = new T.BufferGeometry()
    const tailPoints = new T.BufferAttribute(new Float32Array(27), 3).setUsage(T.DynamicDrawUsage)
    tailGeometry.setAttribute('position', tailPoints)
    const tail = new T.Line(tailGeometry, art.looks[accent(spell)].filaments)
    tail.frustumCulled = false
    scene.add(tail)
    let hit = false, nextSpark = 0, previousAge = 0
    const lastPoint = start.clone()
    const sample = start.clone()
    activeShots++
    const lifetime = Math.min(travel + after, spell.combat.durationSeconds)
    animate(lifetime, (age, dt) => {
      const liveAim = currentAim(caster)
      function positionAt(seconds: number, v: T.Vector3) {
        if (seconds <= travel) flightPoint(curve, seconds / travel, radius, v)
        else v.copy(destination).addScaledVector(outbound, (seconds - travel) / after)
        aim.steer(v, seconds / travel, liveAim)
        v.y = Math.max(s.floorClearance + radius, v.y)
        return v
      }
      if (inRound()) {
        // Sweep short pieces of the curved path even when a frame is delayed.
        const steps = Math.max(1, Math.ceil((age - previousAge) / .04))
        for (let i = 1; i <= steps; i++) {
          positionAt(T.MathUtils.lerp(previousAge, age, i / steps), sample)
          for (const result of contact.sweep(lastPoint, sample, radius, hitTargets[targetId])) {
            register(result.point, result.targets)
            if (result.stop) return true
          }
          lastPoint.copy(sample)
        }
        if (age >= lifetime) finish(lastPoint)
      }
      previousAge = age
      positionAt(age, group.position)
      if (age < travel) {
        positionAt(Math.min(travel, age + 0.025), work)
        if (work.distanceToSquared(group.position) > 0.0001) {
          // Model fronts point down local -Z; rotate without allocating a matrix.
          work.sub(group.position).normalize()
          group.quaternion.setFromUnitVectors(modelForward, work)
        }
      }
      const spin = base === 'earth' ? 7.5 : base === 'wind' ? 4.2 + (stage - 1) * 5.1 : 4.2 + (stage - 1) * 2.2
      parts.rotateZ(dt * (reduced.matches && stage > 1 ? 4.2 : spin))
      if (base === 'fire') parts.scale.setScalar(0.98 + Math.sin(age * (stage === 3 ? 45 : 59)) * 0.11)
      if (base === 'water') parts.scale.set(1 + Math.sin(age * 28) * 0.09, 1, 1.14)
      for (let i = 0; i < tailPoints.count; i++) {
        positionAt(Math.max(0, age - i * 0.015), work)
        tailPoints.setXYZ(i, work.x, work.y, work.z)
      }
      tailPoints.needsUpdate = true
      if (age >= nextSpark) {
        nextSpark = age + (frameMs > 25 ? 0.115 : 0.046)
        const mist = element === 'steam' || element === 'sand'
        const spray = stage > 1 || mist
        emit(group.position, accent(spell), stage > 1 ? stage * 2 : mist ? 4 : 2, spray ? 0.62 : 0.37,
          base === 'fire' ? 0.44 : spray ? 0.22 : 0.03, base === 'water' && stage > 1 ? -3.4 : -0.75, spray ? 0.36 : 0.21)
      }
      if (!duelMode && !hit && age >= travel) {
        hit = true
        impact(spell, visualRadius)
      }
    }, () => {
      group.removeFromParent()
      tail.removeFromParent()
      tailGeometry.dispose()
      activeShots--
    })
  }
  const modelForward = new T.Vector3(0, 0, -1)

  function makeSigil(cast: Cast, strokes: Set<number>, arrival: PaperArrival, center: T.Vector3, width: number, element: Element) {
    if (activeSigils >= s.sigilLimit) return
    const ink = document.createElement('canvas')
    ink.width = Math.round(Math.min(512, 512 * arrival.aspect))
    ink.height = Math.max(1, Math.round(ink.width / arrival.aspect))
    const ctx = ink.getContext('2d')!
    const size = { width: ink.width, height: ink.height }
    for (const stroke of cast.sheet.strokes) {
      if (strokes.has(stroke.id)) paintInk(ctx, cast.sheet, size, stroke.points, 0, true, true)
    }
    const texture = new T.CanvasTexture(ink)
    texture.colorSpace = T.SRGBColorSpace
    const material = new T.MeshBasicMaterial({
      map: texture, color: palette[element].hue, opacity: 0.95, transparent: true, depthWrite: false, toneMapped: false,
      blending: T.AdditiveBlending,
    })
    const geometry = new T.PlaneGeometry(width, width / arrival.aspect)
    const sigil = new T.Mesh(geometry, material)
    sigil.position.copy(center)
    sigil.quaternion.copy(camera.quaternion)
    scene.add(sigil)
    activeSigils++
    animate(s.sigilSeconds, age => {
      material.opacity = Math.min(1, 0.36 + age * 7, (s.sigilSeconds - age) * 3.1)
      sigil.scale.setScalar(1 + age * 0.19)
    }, () => {
      sigil.removeFromParent()
      geometry.dispose()
      texture.dispose()
      material.dispose()
      activeSigils--
    })
  }

  function cast(cast: Cast, arrival: PaperArrival) {
    if (duelMode && document.hidden) {
      if (duel.state.phase === 'fighting') waitingCasts.push({ cast, arrival })
      return
    }
    const spells = cast.analysis?.magic.spells.filter(spell => spell.combat.activation.success) ?? []
    if (!spells.length) return
    const round = duel.state.round
    if (duelMode && !duel.cast(round)) return
    const width = Math.max(0.48, Math.min(1.38, arrival.width * camera.aspect * 4.7 * Math.tan(T.MathUtils.degToRad(camera.fov / 2))))
    const offset = new T.Vector3(arrival.x * 2 - 1, 1 - arrival.y * 2, 0.32).unproject(camera)
      .sub(camera.position).normalize()
    const center = camera.position.clone().addScaledVector(offset, 2.35 / Math.max(0.2, forward.dot(offset)))
    const first = appearance(spells[0])
    arrival.color = palette[first].hue
    makeSigil(cast, new Set(spells.flatMap(spell => spell.usedStrokeIds)), arrival, center, width, first)
    // Start the handoff with a short paper-sized flash and a shower of ink light.
    for (let i = 0; i < 5; i++) {
      work.copy(center).add(new T.Vector3((i - 2) * width * 0.19, ((i % 2) - 0.5) * width / arrival.aspect * 0.6, 0.04))
      emit(work, first, 5, 0.72, 0.63, -1.8, 0.41)
    }
    pulse(center, first, width * 0.39, 0.28)
    animate(s.sigilWindup, age => {
      if (age < s.sigilWindup || duelMode && !duel.active(round)) return
      launchSpells(spells, center, width, arrival.aspect, 'player')
    })
  }

  function launchSpells(spells: BasicMagic[], center: T.Vector3, width: number, aspect: number, caster: Fighter) {
    const volleys = spells.slice(0, s.concurrentShots).flatMap(spell => {
      const behavior = spell.behavior
      const origin = spell.launch ? spellOrigin(center, spell.launch.position, width, aspect) : center
      if (spell.combat.delivery === 'barrier') {
        wall(spell, origin)
        return []
      }
      return [{
        spell, origin, laser: spell.combat.delivery === 'laser',
        shots: behavior?.shots ?? [{ position: { x: 0, y: 0 }, relativeSize: null }],
        scale: (1 + (behavior?.outer.circleLayers ?? 0) * .17) *
          (1 + ((spell.evolution?.stage ?? 1) - 1) * .18) * (spell.launch?.sizeScale ?? 1),
      }]
    })
    const waves = Math.min(s.shotLimit, volleys.reduce((max, volley) => Math.max(max, volley.shots.length), 0))
    for (let i = 0; i < waves && activeShots < s.concurrentShots; i++) {
      for (const { spell, origin, laser, shots, scale } of volleys) {
        const shot = shots[i]
        if (!shot) continue
        const radius = Math.min(.29, (shot.relativeSize === null ? .19 : .105 + shot.relativeSize * .29) * scale)
        fireShot(spell, shotOrigin(origin, shot.position, width, radius), radius, laser, caster)
      }
    }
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
    waitingCasts.length = 0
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

  function resize(width: number, height: number, pixelRatio: number) {
    requestedRatio = Math.min(pixelRatio, 1.45)
    renderRatio = frameMs > 31 ? requestedRatio * 0.72 : requestedRatio
    if (renderer.getPixelRatio() !== renderRatio) renderer.setPixelRatio(renderRatio)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    placeDamageLabel()
    renderer.render(scene, camera)
  }
  document.addEventListener('visibilitychange', () => {
    if (!duelMode) return
    if (document.hidden) {
      clock.suspend(duel.state.phase === 'fighting' ? performance.now() : undefined)
      cancelAnimationFrame(frame)
      frame = 0
    } else {
      clock.resume(performance.now())
      wake()
    }
  })

  const acceptsInk = () => duelMode && duel.state.phase === 'fighting' && !document.hidden
  const inkActivity: InkActivity = {
    start(event) {
      if (acceptsInk()) clock.inkStart(event.timeStamp, event.clientX, event.clientY)
    },
    move(event) {
      if (acceptsInk()) clock.inkMove(event.timeStamp, event.clientX, event.clientY)
    },
    end(event) {
      if (acceptsInk()) clock.inkEnd(event.timeStamp)
    },
  }
  return {
    resize, cast, setMode, inkActivity, updateTiming,
    releaseDrawing() {
      if (acceptsInk()) clock.release(performance.now())
    },
  }
}
