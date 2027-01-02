import { createMovementKeys, flickDirection, movementSettings as s, stickAxis, type Direction } from './movement.ts'

export function setupMovementInput(arena: HTMLElement, enabled: () => boolean,
  roll: (direction: Direction, at: number) => void) {
  const stick = arena.querySelector<HTMLElement>('#duel-stick')!
  const keys = createMovementKeys()
  let pointer: { id: number; x: number; y: number; at: number; axis: number; flick: boolean } | undefined

  function clearPointer() {
    const id = pointer?.id
    pointer = undefined
    if (id !== undefined && arena.hasPointerCapture(id)) arena.releasePointerCapture(id)
    stick.hidden = true
  }

  function reset() {
    keys.reset()
    clearPointer()
  }

  arena.addEventListener('pointerdown', event => {
    if (!enabled() || pointer || event.button !== 0 ||
        (event.target as Element).closest('button, #analysis, #duel-result, .graphics-menu')) return
    event.preventDefault()
    const box = arena.getBoundingClientRect()
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, axis: 0, flick: true }
    arena.setPointerCapture(event.pointerId)
    stick.style.left = `${event.clientX - box.left}px`
    stick.style.top = `${event.clientY - box.top}px`
    stick.style.setProperty('--stick-x', '0px')
    stick.hidden = false
  })
  arena.addEventListener('pointermove', event => {
    if (!pointer || event.pointerId !== pointer.id) return
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y
    pointer.flick &&= event.timeStamp - pointer.at <= s.flick.maxMs &&
      Math.abs(dy) <= Math.max(s.stickDeadZone, Math.abs(dx) / s.flick.minHorizontalRatio)
    pointer.axis = stickAxis(dx)
    stick.style.setProperty('--stick-x', `${pointer.axis * 25}px`)
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    arena.addEventListener(type, event => {
      if (!pointer || event.pointerId !== pointer.id) return
      const direction = type === 'pointerup' && pointer.flick
        ? flickDirection(event.clientX - pointer.x, event.clientY - pointer.y, event.timeStamp - pointer.at) : 0
      clearPointer()
      if (direction && enabled()) roll(direction, event.timeStamp)
    })
  }
  const directionFor = (code: string) => code === 'KeyA' ? -1 : code === 'KeyD' ? 1 : 0
  window.addEventListener('keydown', event => {
    const direction = directionFor(event.code)
    if (!direction || !enabled() || event.ctrlKey || event.altKey || event.metaKey ||
        (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) return
    event.preventDefault()
    if (keys.down(direction, event.timeStamp, event.repeat)) roll(direction, event.timeStamp)
  })
  window.addEventListener('keyup', event => {
    const direction = directionFor(event.code)
    if (direction) keys.up(direction)
  })
  window.addEventListener('blur', reset)
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset() })
  return {
    get axis() { return pointer?.axis || keys.axis },
    reset,
  }
}
