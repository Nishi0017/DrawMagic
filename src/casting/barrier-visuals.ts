import * as T from 'three'
import { barrierPose, type Barrier, type GuardResult } from '../duel/barrier.ts'
import type { DuelPose } from '../duel/movement.ts'
import type { Fighter } from '../duel/state.ts'
import type { Element } from '../magic/definitions.ts'
import { combatSettings } from '../magic/combat-settings.ts'
import { barrierEffects as s, damageTier, localImpact, traceCracks, visualRandom, type BarrierOutline } from './barrier-effects-model.ts'
import { createBarrierFragments } from './barrier-fragments.ts'
import { createBarrierSurface } from './barrier-surface.ts'
import { palette } from './settings.ts'

type Surface = ReturnType<typeof createBarrierSurface>
type Face = ReturnType<typeof barrierPose>
type Exit = { surface: Surface; face: Face; since: number; kind: 'expired' | 'replaced' | 'broken' }
const motifs: Partial<Record<Element, number>> = { fire: 3, water: 5, wind: 4, earth: 2, neutral: 6 }
const resistTint = new T.Color('#80ffe0'), strainTint = new T.Color('#ffd18a')
const sign = (owner: Fighter) => owner === 'player' ? 1 : -1
const elementOf = (barrier: Barrier) => barrier.spell.fusion?.primary ?? barrier.spell.element

export function createBarrierVisuals(scene: T.Scene, arena: HTMLElement,
  burst: (point: T.Vector3, color: T.Color, count: number, spread: number, lift: number, gravity: number, life: number, random: () => number) => void) {
  const geometry = new T.PlaneGeometry(1, 1, 20, 16)
  const spark = new T.Vector3(), impactTint = new T.Color()
  let random = visualRandom(637)

  function view(owner: Fighter) {
    const surfaces = [createBarrierSurface(geometry), createBarrierSurface(geometry)]
    scene.add(...surfaces.map(s => s.group))
    const hud = arena.querySelector<HTMLElement>(`#${owner}-barrier`)!
    return { surfaces, active: undefined as { surface: Surface; barrier: Barrier } | undefined,
      exit: undefined as Exit | undefined, fragments: createBarrierFragments(scene), hud,
      time: hud.querySelector('output')!, meter: hud.querySelector('meter')!,
      notice: arena.querySelector<HTMLOutputElement>(`#${owner}-guard`)!,
      feedback: 0, struck: -Infinity, blockedTotal: 0, hitTotal: 0, strain: false, resisted: false, broken: false,
      partial: false, kick: 0, kickAt: -Infinity,
    }
  }

  const views = { player: view('player'), cpu: view('cpu') }
  type View = ReturnType<typeof view>

  function retire(item: View, face: Face, now: number, kind: Exit['kind']) {
    if (!item.active) return
    if (item.exit) item.exit.surface.group.visible = false
    item.exit = { surface: item.active.surface, face, since: now, kind }
    item.active = undefined
  }

  function renderSurface(surface: Surface, face: Face, now: number, age: number, fade: number, motion: boolean, exit = 0) {
    const look = surface.look
    look.age.value = age
    look.fade.value = fade
    look.motion.value = motion ? 1 : 0
    surface.exitProgress.value = exit
    let pressure = 0
    for (let i = 0; i < s.impacts; i++) {
      const t = Math.max(0, Math.min(1, now - surface.hits[i]))
      const impact = look.impacts.value[i]
      impact.z = t
      if (motion && t < .27) pressure += impact.w * Math.sin(Math.PI * Math.min(1, t / .24)) * (1 - t / .29) ** 2
    }
    const push = Math.max(-.075, Math.min(.075, pressure * .106))
    surface.group.position.set(face.x + Math.sin(face.angle) * push, face.y, face.z + Math.cos(face.angle) * push)
    surface.group.rotation.y = face.angle
    surface.group.visible = fade > 0
  }

  return {
    clear() {
      random = visualRandom(637)
      for (const item of Object.values(views)) {
        for (const surface of item.surfaces) surface.group.visible = false
        item.fragments.clear()
        item.active = item.exit = undefined
        item.hud.hidden = item.notice.hidden = true
        item.hud.removeAttribute('data-low')
        item.feedback = item.blockedTotal = item.hitTotal = item.kick = 0
        item.struck = item.kickAt = -Infinity
        item.notice.value = ''
      }
    },

    deploy(barrier: Barrier, pose: DuelPose, now: number, outline: BarrierOutline) {
      const item = views[barrier.owner]
      if (item.active) retire(item, barrierPose(item.active.barrier, pose), now, 'replaced')
      const surface = item.surfaces.find(s => s !== item.exit?.surface)!
      const element = elementOf(barrier), look = palette[element]
      surface.setOutline(outline, barrier.width, barrier.height)
      surface.look.tint.value.set(look.hue)
      surface.look.light.value.set(look.light)
      surface.look.motif.value = motifs[barrier.spell.combat.baseElement] ?? 3
      surface.look.damage.value = 0
      surface.look.impacts.value.forEach(v => v.set(0, 0, 1, 0))
      surface.hits.fill(-Infinity)
      surface.hitCount = surface.crackCount = 0
      surface.lastLeak = -Infinity
      surface.crackGeometry.setDrawRange(0, 0)
      surface.lines.material.color.set(look.light)
      item.active = { surface, barrier }
      item.meter.max = barrier.maximum
    },

    guard(result: GuardResult, pose: DuelPose, now: number, attack: Element, reduced: boolean, economy: boolean) {
      const barrier = result.barrier, item = views[barrier.owner]
      const broken = barrier.durability === 0, strain = result.multiplier > 1
      const rapid = now - item.struck < s.merge
      const force = Math.min(1, .22 + result.blocked / 95)
      item.blockedTotal = (rapid ? item.blockedTotal : 0) + result.blocked
      item.hitTotal = (rapid ? item.hitTotal : 0) + 1
      item.broken = broken || (rapid && item.broken)
      item.resisted = result.resisted || (rapid && item.resisted)
      item.strain = strain || (rapid && item.strain)
      item.partial = (result.damage > 0 && !broken) || (rapid && item.partial)
      item.notice.value = [
        barrier.owner === 'player' ? '自分' : 'リオ', item.broken ? 'GUARD BREAK' : 'GUARD',
        item.resisted ? 'RESIST' : item.strain ? 'WEAK' : '', Number(item.blockedTotal.toFixed(1)),
        item.hitTotal > 1 ? `×${item.hitTotal}` : '', item.partial && !item.broken ? 'PARTIAL' : '',
      ].filter(value => value !== '').join(' · ')
      item.notice.dataset.kind = item.broken ? 'break' : item.resisted ? 'resist' : item.strain ? 'weak' : 'guard'
      item.notice.hidden = false
      item.feedback = now + combatSettings.barrier.feedbackSeconds
      if (barrier.owner === 'player' && (!rapid || broken || force * .048 > item.kick)) {
        item.kickAt = now
        item.kick = broken ? .110 : force * .048
      }
      item.struck = now

      const active = item.active
      if (!active || active.barrier !== barrier) return
      const { surface } = active
      const face = barrierPose(barrier, pose)
      const hit = localImpact(result.point, face, barrier.width, barrier.height)
      const index = surface.hitCount++ % s.impacts
      const tint = surface.look.hitColors.value[index].set(palette[attack].light)
      if (result.resisted || strain) tint.lerp(result.resisted ? resistTint : strainTint, .64)
      surface.hits[index] = now
      surface.look.impacts.value[index].set(hit.x + .5, hit.y + .5, 0, (broken ? 1.14 : force) * sign(barrier.owner))
      const strength = surface.look.impacts.value[index]
      // The shader uses the signed force for deformation and its magnitude for light.
      if (!reduced && !rapid) {
        burst(spark.copy(result.point), impactTint.set(palette[attack].hue),
          economy ? 3 : 5 + Math.round(force * 7), 1 + force * .9, .48, -1.8, .35, random)
      }
      const tier = damageTier(barrier.durability / barrier.maximum)
      if (tier) {
        surface.crackCount = traceCracks(surface.buffer, surface.crackCount, hit, tier, random() * Math.PI * 2)
        surface.cracks.needsUpdate = true
      }
      if (!broken) return
      strength.w = sign(barrier.owner) * (reduced ? .75 : 1.32)
      surface.crackCount = traceCracks(surface.buffer, surface.crackCount, hit, 3, random() * Math.PI * 2)
      surface.cracks.needsUpdate = true
      if (!reduced) {
        item.fragments.begin(now, face, barrier.width, barrier.height, hit, sign(barrier.owner),
          surface.look.tint.value, surface.look.light.value, random)
        burst(spark.copy(result.point), surface.look.tint.value, economy ? 6 : 15, 2.3, .90, -2.8, .52, random)
      }
      retire(item, face, now, 'broken')
    },

    recoil(now: number) {
      const item = views.player, t = Math.max(0, now - item.kickAt)
      return t >= .28 ? 0 : item.kick * 16 * t * Math.exp(-t * 15) * (1 - t / .28)
    },

    update(owner: Fighter, barrier: Barrier | undefined, pose: DuelPose, now: number, reduced: boolean, economy: boolean) {
      const item = views[owner]
      item.notice.hidden = now >= item.feedback
      item.hud.hidden = !barrier
      const active = item.active
      if (active && !barrier) {
        const face = barrierPose(active.barrier, pose)
        retire(item, face, active.barrier.expires, 'expired')
        if (!reduced && now - active.barrier.expires < s.afterglow) {
          const color = active.surface.look.tint.value
          for (const side of [-1, 1]) {
            const x = side * active.barrier.width * .42
            spark.set(face.x + Math.cos(face.angle) * x, face.y + active.barrier.height * .30, face.z - Math.sin(face.angle) * x)
            burst(spark, color, economy ? 2 : 4, .42, 1.21, .35, .46, random)
          }
        }
      }
      if (active && barrier) {
        const remaining = barrier.expires - now
        const ratio = barrier.durability / barrier.maximum
        const surface = active.surface, face = barrierPose(barrier, pose)
        const low = damageTier(ratio) === 3
        const dissolution = 1 - Math.min(1, remaining / s.dissolve)
        item.hud.toggleAttribute('data-low', low)
        if (item.meter.value !== barrier.durability) item.meter.value = barrier.durability
        const time = `${(Math.ceil(remaining * 10) / 10).toFixed(1)}s`
        if (item.time.value !== time) item.time.value = time
        surface.look.damage.value = low ? 1 : 0
        surface.lines.material.opacity = (1 - dissolution * .87) * (.54 + (1 - ratio) * .37)
        surface.crackGeometry.setDrawRange(0, surface.crackCount * 2)
        renderSurface(surface, face, now, reduced ? 1 : Math.max(0, now - barrier.starts),
          1 - dissolution * .87, !reduced, reduced ? 0 : dissolution * .89)
        if (low && surface.crackCount && !reduced && !economy && now - surface.lastLeak > .21) {
          surface.lastLeak = now
          const index = (surface.crackCount * 2 - 1) * 3
          const x = surface.buffer[index] * barrier.width
          spark.set(face.x + Math.cos(face.angle) * x, face.y + surface.buffer[index + 1] * barrier.height, face.z - Math.sin(face.angle) * x)
          burst(spark, surface.look.tint.value, 2, .34, .8, .08, .43, random)
        }
      }

      const exit = item.exit
      if (exit) {
        const duration = exit.kind === 'broken' ? s.propagation : exit.kind === 'replaced' ? s.replace : s.afterglow
        const t = Math.max(0, (now - exit.since) / duration)
        if (t >= 1) {
          exit.surface.group.visible = false
          item.exit = undefined
        } else {
          const surface = exit.surface
          if (exit.kind === 'broken') {
            surface.crackGeometry.setDrawRange(0, Math.ceil(surface.crackCount * Math.min(1, .54 + t)) * 2)
            surface.lines.material.opacity = (1 - t ** 3) * .97
          } else surface.lines.material.opacity = (1 - t) * .42
          const alpha = (1 - t) * (exit.kind === 'expired' ? .13 : exit.kind === 'replaced' ? .62 : 1)
          renderSurface(surface, exit.face, now, 1, alpha, false, !reduced && exit.kind === 'expired' ? .89 + t * .21 : 0)
        }
      }
      item.fragments.update(now, reduced)
    },
  }
}
