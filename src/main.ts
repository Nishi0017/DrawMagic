import { synchronizeCasts, type PaperArrival } from './casting/sync.ts'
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
const duel = createDuel(state => {
  showDuel(state, inDuel)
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
const createSync = () => synchronizeCasts((cast, arrival) => range?.cast(cast, arrival))
let sync = createSync()
let sentSheets = new WeakSet<Sheet>()
game.addEventListener('parchment:send', event => {
  sentSheets.add((event as CustomEvent<Sheet>).detail)
  range?.releaseDrawing()
})
game.addEventListener('parchment:arrive', event => {
  const arrival = (event as CustomEvent<PaperArrival>).detail
  if (sentSheets.has(arrival.sheet)) sync.arrive(arrival)
})
game.addEventListener('magic:cast', event => {
  const cast = (event as CustomEvent<Cast & { sourceSheet: Sheet }>).detail
  if (sentSheets.has(cast.sourceSheet)) sync.accept(cast.sourceSheet, cast)
})
const recognition = setupRecognitionDebug(game)
game.querySelector('#analysis-toggle')!.addEventListener('click', () => range?.updateTiming())
parchment = setupParchment(game.querySelector<HTMLElement>('.parchment')!, arena, recognition.update, range?.inkActivity)

function enterMode(nextDuel: boolean) {
  inDuel = nextDuel
  modeLab.setAttribute('aria-pressed', String(!inDuel))
  modeDuel.setAttribute('aria-pressed', String(inDuel))
  sentSheets = new WeakSet()
  sync = createSync()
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
