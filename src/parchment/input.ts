import type { PaperArrival } from '../casting/sync.ts'
import { createPaperSway, toPaperLocal, type PaperPose } from './sway.ts'
import { canvasSize } from '../canvas-size.ts'
import { flightPose, flightTiming, liftSettings, paintLift, peelPose } from './lift.ts'
import { makeGrain, paintInk, paintPaper } from './paint.ts'
import {
  canReleaseSheet, clipToSheet, fitSheet, isOnSheet, peelThreshold,
  type InkPoint, type Sheet, type Stroke,
} from './sheet.ts'

type Gesture =
  | { kind: 'ink'; id: number; stroke: Stroke; painted: number; leftPaper: boolean }
  | { kind: 'peel'; id: number; originX: number; originY: number; distance: number; moved: boolean }

export interface InkActivity {
  start(event: PointerEvent): void
  move(event: PointerEvent): void
  end(event: PointerEvent): void
}

export function setupParchment(panel: HTMLElement, arena: HTMLCanvasElement, onSheetChange: (sheet?: Sheet) => void,
  activity?: InkActivity) {
  const paper = panel.querySelector<HTMLCanvasElement>('#paper')!
  const bed = panel.querySelector<HTMLElement>('.paper-bed')!
  const surface = panel.querySelector<HTMLElement>('.paper-surface')!
  const grip = panel.querySelector<HTMLButtonElement>('#peel')!
  const undo = panel.querySelector<HTMLButtonElement>('#undo')!
  const clear = panel.querySelector<HTMLButtonElement>('#clear')!
  const status = panel.querySelector<HTMLElement>('#paper-status')!
  const ctx = paper.getContext('2d')!
  const grain = makeGrain()
  const sway = createPaperSway()
  let pose: PaperPose = { x: 0, y: 0, angle: 0 }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  let sheet: Sheet | undefined
  let latestSent: Sheet | undefined
  let firstTime = 0
  let nextId = 0
  let gesture: Gesture | undefined
  let frame = 0
  let peelView: HTMLCanvasElement | undefined
  let returningFrame = 0
  let enabled = true
  const flights = new Map<HTMLCanvasElement, number>()

  const viewport = () => ({ width: paper.clientWidth, height: paper.clientHeight })

  function updateSway(speed: number, seconds: number) {
    if (seconds === Infinity || reducedMotion.matches || gesture?.kind === 'peel' || peelView) {
      sway.reset()
      speed = 0
      seconds = 0
    }
    pose = sway.step(speed, seconds, paper.clientWidth)
    const transform = pose.x || pose.y || pose.angle
      ? `translate(${pose.x}px, ${pose.y}px) rotate(${pose.angle}rad)` : ''
    if (surface.style.transform !== transform) surface.style.transform = transform
  }

  function updateControls() {
    const blocked = !enabled || Boolean(gesture) || !sheet?.strokes.length
    undo.disabled = blocked
    clear.disabled = blocked
    grip.setAttribute('aria-disabled', String(blocked && gesture?.kind !== 'peel'))
  }

  function repaint() {
    const size = viewport()
    if (size.width === 0 || size.height === 0) return
    const pixels = canvasSize(size.width, size.height, devicePixelRatio)
    if (paper.width !== pixels.width || paper.height !== pixels.height) {
      paper.width = pixels.width
      paper.height = pixels.height
    }
    ctx.setTransform(pixels.width / size.width, 0, 0, pixels.height / size.height, 0, 0)
    paintPaper(ctx, size, grain)
    if (!sheet) return
    for (const stroke of sheet.strokes) paintInk(ctx, sheet, size, stroke.points, 0)
    if (gesture?.kind === 'ink') {
      paintInk(ctx, sheet, size, gesture.stroke.points, 0, false)
      gesture.painted = gesture.stroke.points.length
    }
  }

  function showLift(distance: number) {
    if (!peelView) {
      peelView = newOverlay()
      bed.append(peelView)
      bed.classList.add('is-peeling')
    }
    paintLift(peelView, paper, peelPose(distance, paper.clientHeight))
    grip.classList.toggle('is-ready', distance >= peelThreshold(paper.clientHeight))
  }

  function newOverlay() {
    const overlay = document.createElement('canvas')
    overlay.width = paper.width
    overlay.height = paper.height
    overlay.className = 'paper-overlay'
    overlay.setAttribute('aria-hidden', 'true')
    return overlay
  }

  function stopReturn() {
    cancelAnimationFrame(returningFrame)
    peelView?.remove()
    peelView = undefined
    bed.classList.remove('is-peeling')
    grip.classList.remove('is-ready')
  }

  function returnPaper(distance: number) {
    if (!peelView || reducedMotion.matches || distance <= 0) {
      stopReturn()
      return
    }
    const start = performance.now()
    function tick(now: number) {
      const remaining = Math.max(0, 1 - (now - start) / 200)
      if (remaining === 0) {
        stopReturn()
      } else {
        showLift(distance * remaining ** 3)
        returningFrame = requestAnimationFrame(tick)
      }
    }
    returningFrame = requestAnimationFrame(tick)
  }

  function sendPaper(distance: number) {
    if (!enabled || !sheet?.strokes.length) return
    updateSway(0, Infinity)
    const sentSheet = sheet
    latestSent = sentSheet
    const overlay = peelView ?? newOverlay()
    const source = document.createElement('canvas')
    source.width = paper.width
    source.height = paper.height
    source.getContext('2d')!.drawImage(paper, 0, 0)
    const size = viewport()
    const bedBox = bed.getBoundingClientRect()
    const arenaBox = arena.getBoundingClientRect()
    const center = bedBox.top + bedBox.height / 2
    const boundary = arenaBox.bottom - center
    const target = arenaBox.top + arenaBox.height * liftSettings.arrivalPosition - center
    const initial = peelPose(distance, size.height)
    const reduced = reducedMotion.matches
    const { travel, hold, fade } = flightTiming(reduced)
    const litInk = document.createElement('canvas')
    litInk.width = source.width
    litInk.height = source.height
    const light = litInk.getContext('2d')!
    light.setTransform(source.width / size.width, 0, 0, source.height / size.height, 0, 0)
    for (const stroke of sentSheet.strokes) {
      paintInk(light, sentSheet, size, stroke.points, 0, true, true)
    }

    overlay.classList.add('paper-flight')
    overlay.style.width = `${size.width}px`
    overlay.style.height = `${size.height}px`
    bed.append(overlay)
    peelView = undefined
    stopReturn()
    paintLift(overlay, source, initial)
    const start = performance.now()
    let arrival: PaperArrival | undefined
    let arrivedAt = 0
    let failureShown = false
    let waited = 0
    let previous = start
    function animate(now: number) {
      if (arrival?.waiting && waited < liftSettings.maxMagicWaitMs) {
        waited += Math.min(liftSettings.maxMagicWaitMs - waited, now - previous)
      }
      previous = now
      let elapsed = arrival ? travel + Math.max(0, now - arrivedAt - waited) : Math.max(0, now - start)
      if (!arrival && elapsed >= travel) {
        // Keep the arrival and fade visible even when a frame stalls during travel.
        arrivedAt = now
        elapsed = travel
        paintLift(overlay, source, flightPose(initial, boundary, target, size.width, travel, reduced))
        const rect = overlay.getBoundingClientRect()
        const view = arena.getBoundingClientRect()
        arrival = {
          sheet: sentSheet,
          x: (rect.x + rect.width / 2 - view.x) / view.width,
          y: (rect.y + rect.height / 2 - view.y) / view.height,
          width: rect.width / view.width,
          aspect: size.width / size.height,
          waiting: false,
        }
        panel.dispatchEvent(new CustomEvent('parchment:arrive', { bubbles: true, detail: arrival }))
      }
      const outcome = arrival?.activation?.result
      const lit = outcome === 'success' || outcome === 'partial'
      if (lit && arrival?.color) overlay.style.setProperty('--flight-light', arrival.color)
      if (!failureShown && outcome === 'failed') {
        failureShown = true
        overlay.classList.add('is-failed')
        if (latestSent === sentSheet && !sheet) status.textContent = '発動失敗。次の白紙に描けます。'
      }
      if (elapsed >= travel + hold + fade) {
        overlay.remove()
        flights.delete(overlay)
        return
      }
      paintLift(overlay, source, flightPose(initial, boundary, target, size.width, elapsed, reduced), lit ? litInk : undefined)
      flights.set(overlay, requestAnimationFrame(animate))
    }
    flights.set(overlay, requestAnimationFrame(animate))

    sheet = undefined
    nextId = 0
    repaint()
    updateControls()
    status.textContent = '羊皮紙を送り出しました。次の白紙に描けます。'
    // Hand off the original geometry and timing independently of the bitmap.
    panel.dispatchEvent(new CustomEvent<Sheet>('parchment:send', { bubbles: true, detail: sentSheet }))
    onSheetChange()
  }

  function point(event: PointerEvent): InkPoint {
    const box = bed.getBoundingClientRect()
    const size = { width: box.width, height: box.height }
    const position = toPaperLocal(event.clientX - box.left, event.clientY - box.top, size.width, size.height, pose)
    const fit = fitSheet(sheet!, size)
    return {
      x: (position.x - fit.x) / fit.scale,
      y: (position.y - fit.y) / fit.scale,
      time: Math.max(0, event.timeStamp - firstTime),
    }
  }

  function schedulePaint() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (gesture?.kind === 'ink' && gesture.painted < gesture.stroke.points.length) {
        paintInk(ctx, sheet!, viewport(), gesture.stroke.points, gesture.painted, false)
        gesture.painted = gesture.stroke.points.length
      } else if (gesture?.kind === 'peel') {
        showLift(gesture.distance)
      }
    })
  }

  function addSample(event: PointerEvent, ink: Extract<Gesture, { kind: 'ink' }>) {
    if (ink.leftPaper) return
    const sample = point(event)
    const previous = ink.stroke.points.at(-1)!
    const inside = isOnSheet(sample, sheet!)
    const next = inside ? sample : clipToSheet(previous, sample, sheet!)
    if (next.x !== previous.x || next.y !== previous.y) ink.stroke.points.push(next)
    ink.leftPaper = !inside
    if (inside) activity?.move(event)
    else activity?.end(event)
  }

  function startInk(event: PointerEvent) {
    if (!enabled || gesture || event.button !== 0) return
    stopReturn()
    if (!sheet) {
      sheet = { ...viewport(), strokes: [] }
      firstTime = event.timeStamp
    }
    const start = point(event)
    if (!isOnSheet(start, sheet)) return
    paper.setPointerCapture(event.pointerId)
    gesture = { kind: 'ink', id: event.pointerId, stroke: { id: nextId++, points: [start] }, painted: 0, leftPaper: false }
    activity?.start(event)
    updateControls()
    schedulePaint()
  }

  function updatePeel(event: PointerEvent, peel: Extract<Gesture, { kind: 'peel' }>) {
    const dy = peel.originY - event.clientY
    peel.distance = Math.max(0, dy)
    // Once the pointer has started a drag, releasing near the origin cancels it.
    peel.moved ||= Math.hypot(event.clientX - peel.originX, dy) > 8
  }

  function startPeel(event: PointerEvent) {
    if (!enabled || gesture || event.button !== 0 || !sheet?.strokes.length) return
    stopReturn()
    updateSway(0, Infinity)
    grip.setPointerCapture(event.pointerId)
    gesture = { kind: 'peel', id: event.pointerId, originX: event.clientX, originY: event.clientY, distance: 0, moved: false }
    updateControls()
  }

  function move(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return
    if (gesture.kind === 'ink') {
      for (const sample of event.getCoalescedEvents?.() ?? []) addSample(sample, gesture)
      addSample(event, gesture)
    } else {
      updatePeel(event, gesture)
    }
    schedulePaint()
  }

  function finish(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return
    const cancelled = event.type !== 'pointerup'
    const active = gesture
    gesture = undefined
    if (active.kind === 'ink') {
      if (!cancelled) {
        addSample(event, active)
        sheet!.strokes.push(active.stroke)
        paintInk(ctx, sheet!, viewport(), active.stroke.points, active.painted)
        onSheetChange(sheet)
        status.textContent = ''
      } else {
        if (!sheet!.strokes.length) sheet = undefined
        repaint()
      }
      if (!active.leftPaper) activity?.end(event)
    } else {
      if (!cancelled) updatePeel(event, active)
      if (!cancelled && !active.moved) {
        sendPaper(0)
      } else if (canReleaseSheet(sheet!, active.distance, paper.clientHeight, cancelled)) {
        sendPaper(active.distance)
      } else {
        returnPaper(active.distance)
      }
    }
    updateControls()
  }

  paper.addEventListener('pointerdown', startInk)
  grip.addEventListener('pointerdown', startPeel)
  const pointerTargets: HTMLElement[] = [paper, grip]
  for (const target of pointerTargets) {
    target.addEventListener('pointermove', move)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      target.addEventListener(type, finish)
    }
  }
  panel.addEventListener('contextmenu', event => event.preventDefault())
  undo.addEventListener('click', () => {
    if (!enabled || gesture || !sheet) return
    stopReturn()
    sheet.strokes.pop()
    if (!sheet.strokes.length) sheet = undefined
    repaint()
    updateControls()
    onSheetChange(sheet)
  })
  clear.addEventListener('click', () => {
    if (!enabled || gesture) return
    stopReturn()
    sheet = undefined
    repaint()
    updateControls()
    onSheetChange()
  })
  grip.addEventListener('click', event => {
    if (event.detail === 0 && !gesture && sheet?.strokes.length) sendPaper(0)
  })

  const observer = new ResizeObserver(() => {
    repaint()
    stopReturn()
    if (gesture?.kind === 'peel') showLift(gesture.distance)
  })
  observer.observe(paper)
  window.addEventListener('resize', repaint)
  updateControls()

  function cancelGesture(keepInk = false) {
    const active = gesture
    gesture = undefined
    if (active) {
      if (keepInk && active.kind === 'ink' && sheet) {
        sheet.strokes.push(active.stroke)
        status.textContent = ''
        onSheetChange(sheet)
      }
      const node = active.kind === 'ink' ? paper : grip
      if (node.hasPointerCapture(active.id)) node.releasePointerCapture(active.id)
    }
    cancelAnimationFrame(frame)
    frame = 0
    stopReturn()
  }

  function interrupt() {
    if (!gesture) return
    cancelGesture(true)
    repaint()
    updateControls()
  }
  window.addEventListener('blur', interrupt)
  document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt() })

  return {
    updateSway,
    setEnabled(next: boolean) {
      if (next === enabled) return
      enabled = next
      if (!enabled) {
        interrupt()
      }
      updateControls()
    },
    reset() {
      cancelGesture()
      updateSway(0, Infinity)
      for (const [overlay, id] of flights) {
        cancelAnimationFrame(id)
        overlay.remove()
      }
      flights.clear()
      sheet = latestSent = undefined
      firstTime = nextId = 0
      status.textContent = ''
      repaint()
      updateControls()
    },
  }
}
