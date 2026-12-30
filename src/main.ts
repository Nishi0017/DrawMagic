import { createArena } from './arena.ts'
import { canvasSize } from './canvas-size.ts'
import { setupParchment } from './parchment/input.ts'
import { setupRecognitionDebug } from './recognition/debug.ts'
import './style.css'
import './recognition/debug.css'

const arena = document.querySelector<HTMLCanvasElement>('#arena')!
const arenaStatus = document.querySelector<HTMLParagraphElement>('#arena-status')!

let renderArena: ReturnType<typeof createArena> | undefined
try {
  renderArena = createArena(arena)
} catch {
  arenaStatus.hidden = false
}

function resizeArena() {
  if (arena.clientWidth > 0 && arena.clientHeight > 0) {
    const { pixelRatio } = canvasSize(arena.clientWidth, arena.clientHeight, window.devicePixelRatio)
    renderArena?.(arena.clientWidth, arena.clientHeight, pixelRatio)
  }
}

const observer = new ResizeObserver(resizeArena)
observer.observe(arena)
window.addEventListener('resize', resizeArena)
const game = document.querySelector<HTMLElement>('.game')!
const onSheetChange = setupRecognitionDebug(game)
setupParchment(game.querySelector<HTMLElement>('.parchment')!, arena, onSheetChange)
