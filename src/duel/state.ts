import { combatSettings } from '../magic/combat-settings.ts'

export type Fighter = 'player' | 'cpu'
export const opponentOf = (fighter: Fighter): Fighter => fighter === 'cpu' ? 'player' : 'cpu'
export type DuelPhase = 'ready' | 'fighting' | 'victory' | 'defeat' | 'draw'
export interface DuelState {
  round: number
  phase: DuelPhase
  hp: Record<Fighter, number>
  maxHp: number
  startedAt: number | null
  endedAt: number | null
  damageDealt: number
  casts: number
  cpuCasts: number
}
export interface DuelHit { target: Fighter; damage: number }
const maximum = combatSettings.duelHp

export function createDuel(onChange: (state: DuelState) => void) {
  const fresh = (round: number): DuelState => ({
    round, phase: 'ready', hp: { player: maximum, cpu: maximum }, maxHp: maximum,
    startedAt: null, endedAt: null, damageDealt: 0, casts: 0, cpuCasts: 0,
  })
  let state = fresh(0)
  const active = (round: number) => state.phase === 'fighting' && state.round === round

  function update(next: DuelState) {
    state = next
    onChange(state)
  }

  return {
    get state() { return state },
    active,
    prepare() { update(fresh(state.round + 1)) },
    start(now: number) {
      if (state.phase === 'ready') update({ ...state, phase: 'fighting', startedAt: now })
    },
    cast(round: number, fighter: Fighter = 'player') {
      if (!active(round)) return false
      update(fighter === 'cpu' ? { ...state, cpuCasts: state.cpuCasts + 1 } : { ...state, casts: state.casts + 1 })
      return true
    },
    // Resolve a simulation step as a batch so simultaneous KOs are symmetric.
    hit(round: number, hits: readonly DuelHit[], now: number) {
      const applied = { player: 0, cpu: 0 }
      if (!active(round)) return applied
      const hp = { ...state.hp }
      for (const { target, damage } of hits) {
        if (!Number.isFinite(damage) || damage <= 0) continue
        const amount = Math.min(hp[target], damage)
        hp[target] -= amount
        applied[target] += amount
      }
      if (!applied.player && !applied.cpu) return applied
      const phase = hp.cpu === 0 && hp.player === 0 ? 'draw'
        : hp.cpu === 0 ? 'victory' : hp.player === 0 ? 'defeat' : 'fighting'
      update({ ...state, hp, phase, endedAt: phase === 'fighting' ? null : now,
        damageDealt: state.damageDealt + applied.cpu })
      return applied
    },
  }
}
