import { barrierMultiplier, type Affinity } from './barrier.ts'
import type { Difficulty } from './cpu-movement.ts'
import { cpuGuardRecipes } from './cpu-recipes.ts'

export const cpuGuardSettings = {
  EASY: { chance: .12, cooldown: 15 },
  NORMAL: { chance: .22, cooldown: 13 },
  HARD: { chance: .34, cooldown: 11 },
  cueSeconds: 4.5,
  recentHitSeconds: 5.5,
  woundedRatio: .45,
  woundedBonus: .10,
} as const

export function createCpuGuard(difficulty: Difficulty, random: () => number = Math.random) {
  const profile = cpuGuardSettings[difficulty]
  let lastCue = -Infinity, lastAttack = -Infinity, lastHit = -Infinity, nextGuard = 0, lastWasGuard = false
  let attack: Affinity | undefined
  return {
    observe(now: number, affinity?: Affinity) {
      lastCue = now
      if (affinity) {
        lastAttack = now
        attack = affinity
      }
    },
    hit(now: number) { lastHit = now },
    reset() {
      lastCue = lastAttack = lastHit = -Infinity
      nextGuard = 0
      lastWasGuard = false
      attack = undefined
    },
    choose(now: number, health: number, active: boolean) {
      const consecutive = lastWasGuard
      lastWasGuard = false
      if (active || consecutive || now < nextGuard) return
      const threat = now - lastCue <= cpuGuardSettings.cueSeconds
      const hit = now - lastHit <= cpuGuardSettings.recentHitSeconds
      if (!threat && !hit) return
      const chance = profile.chance + (health <= cpuGuardSettings.woundedRatio ? cpuGuardSettings.woundedBonus : 0)
      if (random() >= chance) return
      nextGuard = now + profile.cooldown
      lastWasGuard = true
      if (now - lastAttack > cpuGuardSettings.cueSeconds || !attack) return cpuGuardRecipes[Math.floor(random() * cpuGuardRecipes.length)]
      const incoming = attack
      return cpuGuardRecipes.reduce((best, choice) => barrierMultiplier([choice.expected], incoming) <
        barrierMultiplier([best.expected], incoming) ? choice : best)
    },
  }
}
