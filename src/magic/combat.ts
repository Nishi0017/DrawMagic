import { evaluationSettings } from '../evaluation/settings.ts'
import { rankFor } from '../evaluation/shape-quality.ts'
import { clamp } from '../recognition/geometry.ts'
import type { MagicBehavior } from './behavior.ts'
import { combatSettings as s } from './combat-settings.ts'
import { evolvedMagic, type BaseElement, type Element, type Form } from './definitions.ts'

type Delivery = MagicBehavior['delivery']
type CombatInput = {
  element: Element
  form: Form
  behavior?: MagicBehavior
  accuracy: number | null
  complexity: number
  normalizedSpan: number
  barrierSpan?: number
  concentrationCount?: number
}
type Activation = { success: boolean; reason: 'low-accuracy' | 'unscored' | null }
export type PaperActivation = {
  result: 'success' | 'partial' | 'failed' | 'blank'
  reason: 'blank-paper' | 'no-spells' | 'all-spells-failed' | null
  successCount: number
  failedCount: number
}

const evolutionByElement = new Map<Element, { base: BaseElement; stage: 2 | 3 }>()
for (const base of Object.keys(evolvedMagic) as BaseElement[]) {
  const [second, third] = evolvedMagic[base]
  evolutionByElement.set(second.element, { base, stage: 2 })
  evolutionByElement.set(third.element, { base, stage: 3 })
}

const reservedEffects: Partial<Record<Element, 'burn' | 'shock' | 'chill' | 'bind' | 'obscure'>> = {
  fire: 'burn', lava: 'burn', lightning: 'shock', ice: 'chill', plant: 'bind', steam: 'obscure', sand: 'obscure',
}
const accuracyAnchors = evaluationSettings.ranks
  .filter(([rank]) => rank !== 'F')
  .map(([rank, score]) => ({ score, factor: s.accuracy[rank as keyof typeof s.accuracy] }))

function lerp(a: number, b: number, factor: number) {
  return a + (b - a) * factor
}

export function accuracyMultiplier(score: number) {
  for (let i = 1; i < accuracyAnchors.length; i++) {
    const low = accuracyAnchors[i], high = accuracyAnchors[i - 1]
    if (score >= low.score) return lerp(low.factor, high.factor, clamp((score - low.score) / (high.score - low.score)))
  }
  return s.accuracy.E
}

export function hitStun(damage: number) {
  const canStagger = damage >= s.stagger.minDamage
  return { canStagger, seconds: canStagger ? s.stagger.seconds : 0, threshold: s.stagger.minDamage }
}

function spellStats(input: CombatInput, extraWeights: readonly number[]) {
  const { accuracy, element, form, behavior } = input
  const activation: Activation = accuracy === null ? { success: false, reason: 'unscored' }
    : accuracy < s.failureThreshold ? { success: false, reason: 'low-accuracy' } : { success: true, reason: null }
  const evolution = evolutionByElement.get(element)
  const stage = evolution?.stage ?? 1
  const baseElement = evolution?.base ?? element
  const base = s.base[baseElement as keyof typeof s.base]
  const delivery: Delivery = behavior?.delivery ??
    (form === 'beam' ? 'laser' : form === 'barrier' || form === 'ward' ? 'barrier' : 'projectile')
  const mode = s.delivery[delivery]
  const barrier = delivery === 'barrier'
  const normalizedSpan = barrier ? input.barrierSpan ?? input.normalizedSpan : input.normalizedSpan
  const size = clamp((normalizedSpan - s.size.minimumSpan) / (s.size.maximumSpan - s.size.minimumSpan))
  const circleLayers = Math.min(behavior?.outer.circleLayers ?? 0, s.circlePower.length - 1)
  const concentration = Math.max(0, (input.concentrationCount ?? 1) - 1)
  const effects = new Set<keyof typeof s.effects>([
    ...(behavior?.effects.map(effect => effect.kind) ?? []),
    ...(behavior?.aids.filter(aid => aid !== 'multi-shot') ?? []),
    ...(form === 'burst' ? ['blast' as const] : form === 'vortex' ? ['suction' as const] : []),
  ])
  const aids = [...effects].map(effect => s.effects[effect])
  const evolutionFactor = s.evolution.factors[stage - 1]
  const extraPower = evolution ? Math.min(s.evolution.maximumExtraPower,
    extraWeights.reduce((sum, weight) => sum + weight * s.evolution.extraWeightPower, 0)) : 0
  const modifiers = {
    accuracy: accuracyMultiplier(accuracy ?? 0),
    size: barrier ? lerp(...s.barrier.size, size) : lerp(...s.size.power, size),
    complexity: barrier ? 1 : 1 + clamp(input.complexity / 100) * s.complexityBonus,
    border: s.circlePower[circleLayers],
    concentration: barrier ? 1 : 1 + s.concentrationBonus[Math.min(concentration, s.concentrationBonus.length - 1)],
    evolution: evolutionFactor,
    diminishing: 1 + extraPower / evolutionFactor,
    delivery: mode.power,
    aids: barrier ? 1 : aids.reduce((factor, effect) => factor * effect.power, 1),
  }
  const rawMultiplier = Object.values(modifiers).reduce((product, factor) => product * factor, 1)
  const powerCap = Math.min(1, s.maximumSingleMultiplier / rawMultiplier)
  const adjustedPower = activation.success ? base.power * rawMultiplier * powerCap : 0
  const shotCount = !activation.success || delivery === 'barrier' ? 0 : behavior?.shots.length ?? 1
  const plannedEffect = reservedEffects[baseElement]
  const speedScale = behavior?.outer.bonuses.includes('speed') ? s.speedBorder : 1
  return {
    baseElement, stage, basePower: base.power, normalizedSpan,
    accuracy, rank: accuracy === null ? null : rankFor(accuracy), activation, delivery, shotCount,
    projectileSpeed: delivery === 'projectile' ? base.speed * lerp(...s.size.speed, size) * speedScale : null,
    attackRange: lerp(...s.size.range, size) * mode.range + aids.reduce((range, effect) => range + effect.range, 0),
    durationSeconds: mode.duration + (delivery === 'laser' && effects.has('penetration') ? s.penetratingLaserExtraSeconds : 0),
    barrierDurability: barrier && activation.success
      ? Math.max(s.barrier.minimumDurability, Math.min(s.barrier.maximumDurability, s.barrier.baseDurability * rawMultiplier * powerCap)) : null,
    statusEffects: plannedEffect ? [{ kind: plannedEffect, chance: null, durationSeconds: null, magnitude: null }] : [],
    modifiers: { ...modifiers, powerCap },
    singlePower: shotCount ? adjustedPower : 0,
  }
}

export type CombatStats = Omit<ReturnType<typeof spellStats>, 'singlePower'> & {
  finalPower: number
  perShotPower: number
  maxTotalPower: number
  hitStun: ReturnType<typeof hitStun>
  paperMultiplier: number
}

export function calculateCombat(
  spells: readonly (CombatInput & { extraWeights?: readonly number[] })[],
  hasInk: boolean,
): { stats: CombatStats[]; activation: PaperActivation; paperOutput: { beforeCap: number; limit: number; multiplier: number; maxTotalPower: number } } {
  const candidates = spells.map(spell => spellStats(spell, spell.extraWeights ?? []))
  let strongest = 0, beforeCap = 0, successCount = 0
  for (const spell of candidates) {
    if (spell.activation.success) successCount++
    strongest = Math.max(strongest, spell.singlePower)
    beforeCap += spell.singlePower * Math.sqrt(spell.shotCount)
  }
  const limit = Math.min(s.paper.absolutePowerLimit, strongest * s.paper.strongestShotMultiplier)
  const multiplier = beforeCap > limit ? limit / beforeCap : 1
  const stats = candidates.map<CombatStats>(({ singlePower, ...spell }) => {
    const paperMultiplier = spell.shotCount ? multiplier : 1
    const finalPower = singlePower * paperMultiplier
    const maxTotalPower = finalPower * Math.sqrt(spell.shotCount)
    const perShotPower = spell.shotCount ? maxTotalPower / spell.shotCount : 0
    return { ...spell, finalPower, perShotPower, maxTotalPower, hitStun: hitStun(perShotPower), paperMultiplier }
  })
  const failedCount = candidates.length - successCount
  const result = !hasInk ? 'blank' : !successCount ? 'failed' : failedCount ? 'partial' : 'success'
  const reason = result === 'blank' ? 'blank-paper'
    : result === 'failed' ? candidates.length ? 'all-spells-failed' : 'no-spells' : null
  return { stats, activation: { result, reason, successCount, failedCount },
    paperOutput: { beforeCap, limit, multiplier, maxTotalPower: Math.min(beforeCap, limit) } }
}
