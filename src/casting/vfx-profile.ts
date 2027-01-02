import type { BasicMagic } from '../magic/generate.ts'
import type { Shape } from '../recognition/recognize.ts'

export const vfxSettings = {
  lightAt: 15, waveAt: 30, wideLightAt: 50, strongAt: 80,
  residue: .5, formations: 24, impacts: 18,
} as const

const unit = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
const ramp = (value: number, from: number, to: number) => unit((value - from) / (to - from))

export function baseVisual(spell: BasicMagic) {
  if (spell.fusion || (spell.evolution?.stage ?? 1) > 1) return null
  switch (spell.element) {
    case 'fire': case 'water': case 'wind': case 'earth': case 'neutral': return spell.element
    default: return null
  }
}

export function visualPower(power: number) {
  const { lightAt, waveAt, wideLightAt, strongAt } = vfxSettings
  const strength = ramp(power, 0, 110)
  return {
    strength,
    light: .48 * ramp(power, lightAt - 1, wideLightAt) + .80 * ramp(power, wideLightAt, 105),
    reach: 2.2 + 1.9 * ramp(power, lightAt, strongAt) + 1.6 * ramp(power, strongAt, 110),
    wave: ramp(power, waveAt - 1, 100),
    recoil: .035 * ramp(power, lightAt - 1, wideLightAt) + .080 * ramp(power, wideLightAt, 105),
  }
}

export function visualProfile(spell: BasicMagic, shape?: Pick<Shape, 'size'>, seed = 1) {
  const power = visualPower(spell.combat.perShotPower)
  const precision = unit((spell.accuracy ?? spell.combat.accuracy ?? 50) / 100)
  const complexity = unit(spell.complexity / 100)
  const ratio = (shape?.size.width ?? 1) / Math.max(1, shape?.size.height ?? 1)
  const aspect = Math.max(.76, Math.min(1.31, Math.sqrt(Number.isFinite(ratio) ? Math.max(0, ratio) : 1)))
  const span = ramp(spell.combat.normalizedSpan, .08, .74)
  const speed = ramp(spell.combat.projectileSpeed ?? 0, 4, 28)
  const outer = spell.behavior?.outer
  const aids = spell.behavior?.aids ?? []
  return {
    base: baseVisual(spell), element: spell.element, delivery: spell.combat.delivery,
    power, precision, complexity, aspect, seed: seed >>> 0, speed,
    size: .77 + span * .36 + precision * .09 + power.strength * .23,
    drift: .10 + (1 - precision) ** 1.4 * .75,
    trail: .09 + speed * .09 + power.strength * .09 + (aids.includes('homing') ? .035 : 0),
    density: .55 + complexity * .2 + power.strength * .7 + Math.min(3, outer?.circleLayers ?? 0) * .06,
    outer, aids, effects: spell.behavior?.effects ?? [], applications: spell.behavior?.applications ?? [],
    positions: spell.behavior?.shots ?? [], origin: spell.launch?.position,
    shotCount: spell.combat.shotCount, trajectory: spell.behavior?.trajectory, homing: spell.behavior?.homingTrajectory,
  }
}

export type VisualProfile = ReturnType<typeof visualProfile>
export type BaseVisual = NonNullable<VisualProfile['base']>

export function visualRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
