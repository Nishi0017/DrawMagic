import type { CpuPhase } from './cpu.ts'
import type { Direction } from './movement.ts'

export const cpuMovementSettings = {
  EASY: { speed: 2, reaction: .8, dodgeChance: .15, rolling: false },
  NORMAL: { speed: 3, reaction: .5, dodgeChance: .4, rolling: true },
  HARD: { speed: 4, reaction: .25, dodgeChance: .7, rolling: true },
} as const

const behavior = { idle: [.28, .75], move: [.65, 1.6], pauseChance: .48, turnChance: .65, maxTravelLegs: 2,
  rollCooldown: 2.4, responseDuration: .95, reactionGrace: .25 } as const
export type Difficulty = keyof typeof cpuMovementSettings

export function isCpuChanting(phase: CpuPhase) {
  return phase === 'prepare' || phase === 'draw' || phase === 'analyze' || phase === 'charge'
}

export function createCpuMovement(difficulty: Difficulty, random: () => number = Math.random) {
  const profile = cpuMovementSettings[difficulty]
  let axis: Direction | 0 = 0
  let facing: Direction = 1
  let next = 0, reaction = Infinity, canRollAt = 0, travelLegs = 0
  const range = (interval: readonly [number, number]) => interval[0] + (interval[1] - interval[0]) * random()
  function reset() {
    axis = 0
    facing = random() < .5 ? -1 : 1
    next = range(behavior.idle)
    reaction = Infinity
    canRollAt = travelLegs = 0
  }

  return {
    profile,
    get axis() { return axis },
    reset,
    observe(now: number) {
      // One cue may come from a visible sigil or a volley already in flight.
      reaction = Math.min(reaction, now + profile.reaction)
    },
    step(now: number, blocked: boolean) {
      if (now > reaction + behavior.reactionGrace) reaction = Infinity
      if (blocked) return 0
      if (now >= reaction) {
        reaction = Infinity
        if (random() < profile.dodgeChance) {
          facing = axis ? -axis as Direction : facing
          axis = facing
          travelLegs = 1
          next = now + behavior.responseDuration
          if (profile.rolling && now >= canRollAt) {
            canRollAt = now + behavior.rollCooldown
            return facing
          }
        }
      }
      if (now >= next) {
        if (axis && (travelLegs >= behavior.maxTravelLegs || random() < behavior.pauseChance)) {
          axis = 0
          travelLegs = 0
          next = now + range(behavior.idle)
        } else {
          if (random() < behavior.turnChance) facing = -facing as Direction
          axis = facing
          travelLegs++
          next = now + range(behavior.move)
        }
      }
      return 0
    },
  }
}
