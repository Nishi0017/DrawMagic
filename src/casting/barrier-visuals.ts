import * as T from 'three'
import { barrierPose, type Barrier, type GuardResult } from '../duel/barrier.ts'
import type { DuelPose } from '../duel/movement.ts'
import type { Fighter } from '../duel/state.ts'
import { combatSettings } from '../magic/combat-settings.ts'
import { palette } from './settings.ts'

const s = combatSettings.barrier
const border = new Float32Array([-.5,-.5,0, .5,-.5,0, .5,.5,0, -.5,.5,0])
const fractures = [
  [-.44,.46,-.17,.19], [-.17,.19,-.11,-.03], [-.11,-.03,.15,-.21], [.15,-.21,.26,-.47],
  [-.17,.19,.16,.28], [.16,.28,.45,.46], [-.11,-.03,-.27,-.18], [-.27,-.18,-.48,-.14],
  [.15,-.21,.29,-.08], [.29,-.08,.47,-.04], [.16,.28,.21,.48], [-.27,-.18,-.40,-.46],
]

export function createBarrierVisuals(scene: T.Scene, arena: HTMLElement) {
  const plate = new T.PlaneGeometry(1, 1)
  const borderGeometry = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(border, 3))
  const crackGeometry = new T.BufferGeometry().setAttribute('position',
    new T.Float32BufferAttribute(fractures.flatMap(([x,y,a,b]) => [x,y,.008,a,b,.008]), 3))
  function view(owner: Fighter) {
    const group = new T.Group()
    const fill = new T.MeshBasicMaterial({ transparent: true, side: T.DoubleSide, depthWrite: false })
    const edge = new T.LineBasicMaterial({ transparent: true, depthWrite: false })
    const cracks = new T.LineBasicMaterial({ transparent: true, depthWrite: false })
    group.add(new T.Mesh(plate, fill), new T.LineLoop(borderGeometry, edge), new T.LineSegments(crackGeometry.clone(), cracks))
    group.visible = false
    scene.add(group)
    const hud = arena.querySelector<HTMLElement>(`#${owner}-barrier`)!
    const time = hud.querySelector('output')!
    const meter = hud.querySelector('meter')!
    const notice = arena.querySelector<HTMLOutputElement>(`#${owner}-guard`)!
    return { group, fill, edge, cracks, hud, time, meter, notice, last: undefined as Barrier | undefined, feedback: 0, struck: -Infinity, blockedTotal: 0 }
  }
  const views = { player: view('player'), cpu: view('cpu') }

  return {
    clear() {
      for (const item of Object.values(views)) {
        item.group.visible = false
        item.hud.hidden = item.notice.hidden = true
        item.last = undefined
        item.feedback = 0
        item.struck = -Infinity
        item.blockedTotal = 0
        item.notice.value = ''
      }
    },
    guard(result: GuardResult, now: number) {
      const item = views[result.barrier.owner]
      const text = result.barrier.durability === 0 ? 'GUARD BREAK' : 'GUARD'
      const affinity = result.resisted ? ' · RESIST' : ''
      item.blockedTotal = (now - item.struck < .16 ? item.blockedTotal : 0) + result.blocked
      item.notice.value = `${text}${affinity} · ${Number(item.blockedTotal.toFixed(1))}${result.damage > 0 && result.barrier.durability > 0 ? ' · PARTIAL' : ''}`
      item.notice.dataset.kind = result.barrier.durability === 0 ? 'break' : 'guard'
      item.notice.hidden = false
      item.feedback = now + s.feedbackSeconds
      item.struck = now
    },
    update(owner: Fighter, barrier: Barrier | undefined, pose: DuelPose, now: number) {
      const item = views[owner]
      item.notice.hidden = now >= item.feedback
      item.group.visible = Boolean(barrier)
      item.hud.hidden = !barrier
      if (!barrier) return
      if (item.last !== barrier) {
        item.last = barrier
        const look = palette[barrier.spell.fusion?.primary ?? barrier.spell.element]
        item.fill.color.set(look.hue)
        item.edge.color.set(look.light)
        item.cracks.color.set(look.light)
        item.meter.max = barrier.maximum
      }
      const position = barrierPose(barrier, pose)
      const remaining = barrier.expires - now
      const fade = Math.min(1, remaining / s.fadeSeconds)
      const flash = Math.max(0, 1 - (now - item.struck) / .20)
      const ratio = barrier.durability / barrier.maximum
      item.group.position.copy(position)
      item.group.rotation.y = position.angle
      item.group.scale.set(barrier.width, barrier.height, 1)
      item.fill.opacity = (.15 + flash * .15) * fade
      item.edge.opacity = (.77 + flash * .22) * fade
      item.cracks.opacity = Math.min(.85, (1 - ratio) * 1.5) * fade
      const segments = Math.ceil((1 - ratio) * fractures.length)
      const crackLines = item.group.children[2] as T.LineSegments
      crackLines.geometry.setDrawRange(0, segments * 2)
      crackLines.visible = item.cracks.opacity > 0
      item.meter.value = barrier.durability
      item.time.value = `${Math.ceil(remaining * 10) / 10}s`
    },
  }
}
