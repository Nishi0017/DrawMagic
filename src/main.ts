import { createArena } from './arena.ts'
import { canvasSize } from './canvas-size.ts'
import './style.css'

const arena = document.querySelector<HTMLCanvasElement>('#arena')!
const paper = document.querySelector<HTMLCanvasElement>('#paper')!
const arenaStatus = document.querySelector<HTMLParagraphElement>('#arena-status')!

let renderArena: ReturnType<typeof createArena> | undefined
try {
  renderArena = createArena(arena)
} catch {
  arenaStatus.hidden = false
}

const paperContext = paper.getContext('2d')

function resizeCanvases() {
  if (arena.clientWidth > 0 && arena.clientHeight > 0) {
    const { pixelRatio } = canvasSize(arena.clientWidth, arena.clientHeight, window.devicePixelRatio)
    renderArena?.(arena.clientWidth, arena.clientHeight, pixelRatio)
  }

  const { width, height, pixelRatio } = canvasSize(paper.clientWidth, paper.clientHeight, window.devicePixelRatio)
  if (paper.width !== width || paper.height !== height) {
    paper.width = width
    paper.height = height
    paperContext?.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  }
}

const observer = new ResizeObserver(resizeCanvases)
observer.observe(arena)
observer.observe(paper)
window.addEventListener('resize', resizeCanvases)
