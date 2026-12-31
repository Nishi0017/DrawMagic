import { synchronizeCasts, type PaperArrival } from './casting/sync.ts'
import type { Cast } from './magic/analysis-queue.ts'
import type { Sheet } from './parchment/sheet.ts'
import { createArena } from './arena.ts'
import { canvasSize } from './canvas-size.ts'
import { setupParchment } from './parchment/input.ts'
import { setupRecognitionDebug } from './recognition/debug.ts'
import './style.css'
import './recognition/debug.css'

const arena = document.querySelector<HTMLCanvasElement>('#arena')!
const arenaStatus = document.querySelector<HTMLParagraphElement>('#arena-status')!

let range: ReturnType<typeof createArena> | undefined
try {
  range = createArena(arena, document.querySelector<HTMLOutputElement>('#target-damage')!)
} catch {
  arenaStatus.hidden = false
}

function resizeArena() {
  if (arena.clientWidth > 0 && arena.clientHeight > 0) {
    const { pixelRatio } = canvasSize(arena.clientWidth, arena.clientHeight, window.devicePixelRatio)
    range?.resize(arena.clientWidth, arena.clientHeight, pixelRatio)
  }
}

const observer = new ResizeObserver(resizeArena)
observer.observe(arena)
window.addEventListener('resize', resizeArena)
const game = document.querySelector<HTMLElement>('.game')!
const sync = synchronizeCasts((cast, arrival) => range?.cast(cast, arrival))
game.addEventListener('parchment:arrive', event => sync.arrive((event as CustomEvent<PaperArrival>).detail))
game.addEventListener('magic:cast', event => {
  const cast = (event as CustomEvent<Cast & { sourceSheet: Sheet }>).detail
  sync.accept(cast.sourceSheet, cast)
})
const onSheetChange = setupRecognitionDebug(game)
setupParchment(game.querySelector<HTMLElement>('.parchment')!, arena, onSheetChange)
