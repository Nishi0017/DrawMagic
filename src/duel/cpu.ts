import type { Sheet } from '../parchment/sheet.ts'
import type { AnalysisRequest, AnalysisResult } from '../recognition/protocol.ts'
import { cpuRecipes, cpuSettings as s, cpuSheet, type CpuRecipe } from './cpu-recipes.ts'

export type CpuPhase = 'stopped' | 'idle' | 'prepare' | 'draw' | 'analyze' | 'charge' | 'release' | 'failed'
export interface CpuView {
  phase: CpuPhase
  progress: number
  recipe: CpuRecipe | null
  sheet: Sheet | null
  analysis?: AnalysisResult
}

export function chooseRecipe(random: () => number, previous: CpuRecipe | null) {
  const choices = cpuRecipes.filter(recipe => recipe !== previous)
  let roll = random() * choices.reduce((sum, recipe) => sum + recipe.weight, 0)
  return choices.find(recipe => (roll -= recipe.weight) < 0) ?? choices.at(-1)!
}

export function createCpu(
  analyze: (request: AnalysisRequest) => void,
  fire: (sheet: Sheet, result: AnalysisResult, round: number) => void,
  random: () => number = Math.random,
  chooseDefense?: () => CpuRecipe | undefined,
) {
  let phase: CpuPhase = 'stopped', round = -1, age = 0, duration = 0
  let recipe: CpuRecipe | null = null, previous: CpuRecipe | null = null, sheet: Sheet | null = null
  let revision = 0, waitingFor = 0
  let reply: AnalysisResult | null | undefined

  function enter(next: CpuPhase, seconds: number) {
    phase = next
    age = 0
    duration = seconds
  }

  function stop() {
    enter('stopped', 0)
    waitingFor = 0
    recipe = sheet = reply = null
  }

  function idle(seconds: number) {
    recipe = sheet = reply = null
    enter('idle', seconds)
  }

  return {
    get view(): CpuView {
      return { phase, recipe, sheet, analysis: reply ?? undefined, progress: duration ? Math.min(1, age / duration) : 0 }
    },
    start(nextRound: number) {
      stop()
      round = nextRound
      previous = null
      idle(s.firstWait)
    },
    stop,
    receive(id: number, result: AnalysisResult | null) {
      if (phase === 'analyze' && waitingFor === id) {
        reply = result
        waitingFor = 0
      }
    },
    step(dt: number) {
      let remaining = Math.max(0, dt)
      while (phase !== 'stopped') {
        if (phase === 'analyze' && reply !== undefined) {
          enter(reply?.magic.activation.successCount ? 'charge' : 'failed',
            reply?.magic.activation.successCount ? s.charge : s.failure)
        }
        const consumed = Math.min(remaining, duration - age)
        remaining -= consumed
        age += consumed
        if (age < duration) break
        if (phase === 'idle') {
          recipe = chooseDefense?.() ?? chooseRecipe(random, previous)
          previous = recipe
          sheet = cpuSheet(recipe, random)
          enter('prepare', s.preparation)
        } else if (phase === 'prepare') {
          enter('draw', recipe!.seconds / s.drawingSpeed)
        } else if (phase === 'draw') {
          enter('analyze', s.analysisTimeout)
          reply = undefined
          waitingFor = ++revision
          analyze({ revision, sheet: sheet! })
          // A Worker reply is consumed on a subsequent simulation step.
          break
        } else if (phase === 'analyze') {
          waitingFor = 0
          enter('failed', s.failure)
        } else if (phase === 'charge') {
          enter('release', s.release)
          fire(sheet!, reply!, round)
        } else {
          idle(s.wait[0] + random() * (s.wait[1] - s.wait[0]))
        }
      }
    },
  }
}
