import { synchronizeCasts } from './casting/sync.ts'
import type { Cast } from './magic/analysis-queue.ts'
import type { Sheet } from './parchment/sheet.ts'
import { createArena } from './arena.ts'
import { canvasSize } from './canvas-size.ts'
import { createDuelHud } from './duel/hud.ts'
import { createDuel } from './duel/state.ts'
import { setupParchment } from './parchment/input.ts'
import { setupRecognitionDebug } from './recognition/debug.ts'
import './style.css'
import './recognition/debug.css'

const arena = document.querySelector<HTMLCanvasElement>('#arena')!
const arenaStatus = document.querySelector<HTMLParagraphElement>('#arena-status')!
const game = document.querySelector<HTMLElement>('.game')!
const modeLab = game.querySelector<HTMLButtonElement>('#mode-lab')!
const modeDuel = game.querySelector<HTMLButtonElement>('#mode-duel')!
const showDuel = createDuelHud(game)
let inDuel = false
let combatLocked = false
let parchment: ReturnType<typeof setupParchment>
const sync = synchronizeCasts()
const duel = createDuel(state => {
  showDuel(state, inDuel)
  if (inDuel && state.phase !== 'fighting') {
    sync.reset()
    parchment.cancelFlights()
  }
  parchment.setEnabled(!inDuel || state.phase === 'fighting' && !combatLocked)
})

let range: ReturnType<typeof createArena> | undefined
try {
  range = createArena(arena, document.querySelector<HTMLOutputElement>('#target-damage')!, duel, locked => {
    combatLocked = locked
    parchment.setEnabled(!inDuel || duel.state.phase === 'fighting' && !locked)
  }, (speed, dt) => parchment.updateSway(speed, dt))
} catch {
  arenaStatus.hidden = false
  modeDuel.disabled = true
}

function resizeArena() {
  if (arena.clientWidth > 0 && arena.clientHeight > 0) {
    const { pixelRatio } = canvasSize(arena.clientWidth, arena.clientHeight, window.devicePixelRatio)
    range?.resize(arena.clientWidth, arena.clientHeight, pixelRatio)
  }
}

new ResizeObserver(resizeArena).observe(arena)
window.addEventListener('resize', resizeArena)
game.addEventListener('parchment:send', event => {
  sync.send((event as CustomEvent<Sheet>).detail)
  range?.releaseDrawing()
})
game.addEventListener('magic:cast', event => {
  const cast = (event as CustomEvent<Cast & { sourceSheet: Sheet }>).detail
  sync.accept(cast.sourceSheet, cast)
})
const recognition = setupRecognitionDebug(game, (sheet, draft) => parchment?.updateCastPreview(sheet, draft))
game.querySelector('#analysis-toggle')!.addEventListener('click', () => range?.updateTiming())
parchment = setupParchment(game.querySelector<HTMLElement>('.parchment')!, arena, recognition.update, {
  read: sync.read,
  finish: sync.finish,
  observe: () => range?.observeCast(),
  form: (...args) => range?.formCast(...args),
  clearForm: sheet => range?.removeFormation(sheet),
  launch: (cast, arrival) => range?.cast(cast, arrival) ?? true,
  clock: now => inDuel ? range?.gameMs ?? now : now,
}, range?.inkActivity)

function enterMode(nextDuel: boolean) {
  inDuel = nextDuel
  modeLab.setAttribute('aria-pressed', String(!inDuel))
  modeDuel.setAttribute('aria-pressed', String(inDuel))
  sync.reset()
  parchment.reset()
  recognition.reset()
  duel.prepare()
  if (inDuel) duel.start(0)
  range?.setMode(inDuel)
}

modeLab.addEventListener('click', () => { if (inDuel) enterMode(false) })
modeDuel.addEventListener('click', () => { if (!inDuel && range) enterMode(true) })
game.querySelector('#duel-rematch')!.addEventListener('click', () => {
  enterMode(true)
  modeDuel.focus()
})
game.querySelector('#duel-return')!.addEventListener('click', () => {
  enterMode(false)
  modeLab.focus()
})
