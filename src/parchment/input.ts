import type { PaperArrival } from '../casting/sync.ts'
import type { Cast } from '../magic/analysis-queue.ts'
import { castingTiming, createCastTimeline } from '../casting/timing.ts'
import { createCastArt } from './cast-art.ts'
import { createPaperSway, toPaperLocal, type PaperPose } from './sway.ts'
import { canvasSize } from '../canvas-size.ts'
import { flightPose, liftSettings, paintLift, peelPose } from './lift.ts'
import { paintInk } from './paint.ts'
import { makePaperSkins, visualRandom } from './skins.ts'
import { createPaperStack } from './stack.ts'
import { peelColors } from './peel-style.ts'
import type { AnalysisResult } from '../recognition/protocol.ts'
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

export interface PaperCasting {
  read(sheet: Sheet): Cast | undefined
  observe(): void
  form(cast: Cast, arrival: PaperArrival, progress: number, age: number): void
  clearForm(sheet: Sheet): void
  launch(cast: Cast, arrival: PaperArrival): boolean
  finish(sheet: Sheet): void
  clock(now: number): number
}

export function setupParchment(panel: HTMLElement, arena: HTMLCanvasElement, onSheetChange: (sheet?: Sheet) => void,
  casting: PaperCasting, activity?: InkActivity) {
  const paper = panel.querySelector<HTMLCanvasElement>('#paper')!
  const bed = panel.querySelector<HTMLElement>('.paper-bed')!
  const nextPaper = panel.querySelector<HTMLCanvasElement>('.paper-next')!
  const backing = panel.querySelector<HTMLCanvasElement>('.paper-backing')!
  const surface = panel.querySelector<HTMLElement>('.paper-surface')!
  const grip = panel.querySelector<HTMLButtonElement>('#peel')!
  const undo = panel.querySelector<HTMLButtonElement>('#undo')!
  const clear = panel.querySelector<HTMLButtonElement>('#clear')!
  const status = panel.querySelector<HTMLElement>('#paper-status')!
  const ctx = paper.getContext('2d')!
  const skins = makePaperSkins()
  const decoration = visualRandom(crypto.getRandomValues(new Uint32Array(1))[0])
  const stack = createPaperStack(skins.length, decoration)
  const flash = grip.querySelector<SVGPathElement>('.peel-confirm')!
  let confirmation: Animation | undefined
  let preview: ReturnType<typeof peelColors>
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
  const flights = new Map<HTMLCanvasElement, { id: number; sheet: Sheet }>()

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

  function paintStack() {
    const { width, height } = viewport()
    if (!width || !height) return
    const pixels = canvasSize(width, height, devicePixelRatio)
    for (const [canvas, skin] of [[nextPaper, stack.next], [backing, stack.backing]] as const) {
      if (canvas.width === pixels.width && canvas.height === pixels.height && canvas.dataset.skin === String(skin)) continue
      canvas.width = pixels.width
      canvas.height = pixels.height
      canvas.dataset.skin = String(skin)
      canvas.getContext('2d')!.drawImage(skins[skin], 0, 0, pixels.width, pixels.height)
    }
    paper.dataset.skin = String(stack.current)
  }

  function updateCastPreview(source?: Sheet, result?: AnalysisResult) {
    preview = source && source === sheet ? peelColors(result?.magic.spells ?? []) : undefined
    grip.toggleAttribute('data-attuned', !!preview)
    grip.style.setProperty('--peel-left', preview?.left ?? '')
    grip.style.setProperty('--peel-right', preview?.right ?? '')
  }

  function flashFrame() {
    confirmation?.cancel()
    flash.style.setProperty('--peel-flash', preview?.left ?? '#e4c390')
    confirmation = flash.animate([
      { opacity: reducedMotion.matches ? .36 : .92 },
      { opacity: 0 },
    ], { duration: reducedMotion.matches ? 130 : 245, easing: 'ease-out' })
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
    ctx.drawImage(skins[stack.current], 0, 0, size.width, size.height)
    paintStack()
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
    const progress = Math.min(1, distance / peelThreshold(paper.clientHeight))
    grip.style.setProperty('--peel-progress', String(progress))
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
    grip.style.removeProperty('--peel-progress')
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
    let boundary = 0
    let target = 0
    let viewWidth = 0
    let viewHeight = 0
    function positionFlight() {
      viewWidth = innerWidth
      viewHeight = innerHeight
      const bedBox = bed.getBoundingClientRect()
      const arenaBox = arena.getBoundingClientRect()
      const center = bedBox.top + bedBox.height / 2
      boundary = arenaBox.bottom - center
      target = arenaBox.top + arenaBox.height * liftSettings.arrivalPosition - center
      overlay.style.left = `${(bedBox.width - size.width) / 2}px`
      overlay.style.top = `${(bedBox.height - size.height) / 2}px`
    }
    const initial = peelPose(distance, size.height)
    const reduced = reducedMotion.matches
    const art = createCastArt(overlay, skins[stack.current], sentSheet, size, decoration)
    overlay.classList.add('paper-flight')
    overlay.dataset.castPhase = 'travel'
    overlay.style.width = `${size.width}px`
    overlay.style.height = `${size.height}px`
    bed.append(overlay)
    positionFlight()
    peelView = undefined
    stopReturn()
    const scaleRaster = (scale: number) => {
      overlay.width = Math.max(1, Math.ceil(source.width * scale))
      overlay.height = Math.max(1, Math.ceil(source.height * scale))
    }
    scaleRaster(initial.scale)
    paintLift(overlay, source, initial)
    const start = performance.now()
    const timeline = createCastTimeline(start)
    let result: Cast | undefined
    let performanceInput: { complexity: number; success: boolean } | undefined
    let observed = false
    let settled = false
    let failed = false
    let endedAt = 0
    let arrived = false

    function animate(now: number) {
      if (document.hidden) {
        flights.set(overlay, { id: requestAnimationFrame(animate), sheet: sentSheet })
        return
      }
      if (viewWidth !== innerWidth || viewHeight !== innerHeight) {
        positionFlight()
        if (arrived) overlay.style.transform = `translateY(${target}px) scale(${liftSettings.arrivalScale})`
      }
      if (settled) {
        const exit = ((failed ? now : casting.clock(now)) - endedAt)
          / (failed ? castingTiming.failure : castingTiming.release)
        if (exit >= 1) {
          overlay.remove()
          flights.delete(overlay)
          return
        }
        art.floating(1, now - start, reduced, exit, failed)
      } else {
        if (!result) {
          const analyzed = casting.read(sentSheet)
          if (analyzed) {
            result = analyzed
            art.resolve(result)
            performanceInput = {
              complexity: result.analysis?.evaluation.complexity ?? 0,
              success: result.analysis?.magic.spells.some(spell => spell.combat.activation.success) ?? false,
            }
          }
        }
        const step = timeline.step(now, performanceInput)
        if (step.phase === 'travel') {
          paintLift(overlay, source, flightPose(initial, boundary, target, now - start, reduced))
        } else {
          if (!arrived) {
            arrived = true
            scaleRaster(liftSettings.arrivalScale)
            paintLift(overlay, source, flightPose(initial, boundary, target, liftSettings.travelMs, reduced))
          }
          if (step.phase === 'dissolve') art.dissolve(step.progress, reduced)
          else {
            art.floating(step.progress, now - start, reduced)
            if (!observed && performanceInput?.success) {
              observed = true
              casting.observe()
            }
            if (result && performanceInput?.success) {
              const rect = overlay.getBoundingClientRect()
              const view = arena.getBoundingClientRect()
              const arrival: PaperArrival = {
                sheet: sentSheet,
                x: (rect.x + rect.width * art.focus.x - view.x) / view.width,
                y: (rect.y + rect.height * art.focus.y - view.y) / view.height,
                width: rect.width / view.width,
                aspect: size.width / size.height,
              }
              if (step.phase === 'ready') settled = casting.launch(result, arrival)
              if (!settled) casting.form(result, arrival, step.progress, (now - start) / 1000)
              if (settled) {
                endedAt = casting.clock(now)
                art.floating(1, now - start, reduced, .015)
              }
            } else if (step.phase === 'failed') {
              failed = settled = true
              endedAt = now
              if (latestSent === sentSheet && !sheet) status.textContent = '発動失敗。次の白紙に描けます。'
            }
            if (settled) {
              casting.clearForm(sentSheet)
              timeline.finish()
              casting.finish(sentSheet)
            }
          }
        }
        const phase = settled ? failed ? 'failed' : 'released' : step.phase === 'ready' ? 'ink' : step.phase
        if (overlay.dataset.castPhase !== phase) overlay.dataset.castPhase = phase
      }
      flights.set(overlay, { id: requestAnimationFrame(animate), sheet: sentSheet })
    }
    flights.set(overlay, { id: requestAnimationFrame(animate), sheet: sentSheet })

    flashFrame()
    stack.advance()
    sheet = undefined
    updateCastPreview()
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
  repaint()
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

  function cancelFlights() {
    for (const [overlay, flight] of flights) {
      cancelAnimationFrame(flight.id)
      casting.clearForm(flight.sheet)
      overlay.remove()
    }
    flights.clear()
  }

  return {
    updateSway,
    updateCastPreview,
    cancelFlights,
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
      cancelFlights()
      stack.reset()
      confirmation?.cancel()
      updateCastPreview()
      sheet = latestSent = undefined
      firstTime = nextId = 0
      status.textContent = ''
      repaint()
      updateControls()
    },
  }
}
