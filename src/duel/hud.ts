import type { DuelState, Fighter } from './state.ts'

export function createDuelHud(game: HTMLElement) {
  const enemy = game.querySelector<HTMLElement>('#duel-enemy')!
  const player = game.querySelector<HTMLElement>('#duel-player')!
  const values = {
    cpu: game.querySelector<HTMLElement>('#enemy-hp')!,
    player: game.querySelector<HTMLElement>('#player-hp')!,
  }
  const bars = {
    cpu: game.querySelector<HTMLElement>('#enemy-bar')!,
    player: game.querySelector<HTMLElement>('#player-bar')!,
  }
  const result = game.querySelector<HTMLElement>('#duel-result')!
  const outcome = result.querySelector<HTMLElement>('#duel-outcome')!
  const time = result.querySelector<HTMLElement>('#duel-time')!
  const damage = result.querySelector<HTMLElement>('#duel-damage')!
  const casts = result.querySelector<HTMLElement>('#duel-casts')!

  const cpuCasts = result.querySelector<HTMLElement>('#cpu-casts')!

  return (state: DuelState, visible: boolean) => {
    enemy.hidden = !visible
    const final = visible && state.endedAt !== null && state.startedAt !== null
    player.hidden = !visible || final
    for (const id of ['player', 'cpu'] as const satisfies readonly Fighter[]) {
      const hp = state.hp[id], max = state.maxHp
      const displayed = Math.ceil(hp)
      values[id].textContent = `${displayed} / ${max}`
      bars[id].setAttribute('aria-valuemin', '0')
      bars[id].setAttribute('aria-valuemax', String(max))
      bars[id].setAttribute('aria-valuenow', String(displayed))
      bars[id].style.setProperty('--hp', String(hp / max))
    }
    const opened = final && result.hidden
    result.hidden = !final
    if (final) {
      outcome.textContent = state.phase === 'victory' ? 'VICTORY' : state.phase === 'defeat' ? 'DEFEAT' : 'DRAW'
      time.textContent = `${((state.endedAt! - state.startedAt!) / 1000).toFixed(1)}秒`
      damage.textContent = String(Number(state.damageDealt.toFixed(1)))
      casts.textContent = `${state.casts}回`
      cpuCasts.textContent = `${state.cpuCasts}回`
      if (opened) outcome.focus()
    }
  }
}
