export const drawingSlowSettings = {
  // Consecutive samples are one real second apart.
  rates: [.10, .15, .25, .40, .60, .80, 1],
  graceSeconds: .5,
  recoveryPerSecond: 1,
  motionPixels: 6,
} as const

const { rates, graceSeconds, recoveryPerSecond, motionPixels } = drawingSlowSettings
const normalAt = rates.length - 1

export function drawingRate(spent: number) {
  if (spent >= normalAt) return rates[normalAt]
  const i = Math.floor(spent)
  return rates[i] + (rates[i + 1] - rates[i]) * (spent - i)
}

function integrateSlow(from: number, duration: number, cap = 1) {
  const end = from + duration
  let area = 0
  // Integrate each linear segment, including frames that cross a knot.
  while (from < Math.min(end, normalAt)) {
    const next = Math.min(end, Math.floor(from) + 1)
    const a = drawingRate(from), b = drawingRate(next)
    const width = next - from
    if (a >= cap) area += width * cap
    else if (b <= cap) area += width * (a + b) / 2
    else area += width * (cap - (cap - a) ** 2 / (2 * (b - a)))
    from = next
  }
  return area + (end - from) * cap
}

export function createDuelClock() {
  let last: number | undefined
  let realSeconds = 0, gameSeconds = 0, delivered = 0
  let spent = 0, slowUntil = 0, cpuSeconds = 0, capUntil = 0, cpuCap = 1
  let anchor: { x: number; y: number } | undefined

  function advance(now: number) {
    if (last === undefined) {
      last = now
      return
    }
    if (now <= last) return
    const dt = (now - last) / 1000
    last = now
    const slow = Math.min(dt, Math.max(0, slowUntil - realSeconds))
    const idle = dt - slow
    const game = integrateSlow(spent, slow) + idle
    const capped = Math.min(dt, Math.max(0, capUntil - realSeconds))
    if (capped > 0) {
      const cappedSlow = Math.min(slow, capped)
      cpuSeconds += game - integrateSlow(spent, cappedSlow) +
        integrateSlow(spent, cappedSlow, cpuCap) - (capped - cappedSlow) * (1 - cpuCap)
    } else cpuSeconds += game
    gameSeconds += game
    spent = Math.max(0, spent + slow - idle * recoveryPerSecond)
    realSeconds += dt
  }

  function renewGrace() {
    slowUntil = realSeconds + graceSeconds
  }

  function finishDrawing() {
    slowUntil = realSeconds
    anchor = undefined
  }

  return {
    get seconds() { return gameSeconds },
    get cpuSeconds() { return cpuSeconds },
    get cpuSlowRemaining() { return Math.max(0, capUntil - realSeconds) },
    get cpuRate() { return Math.min(this.view.rate, realSeconds < capUntil ? cpuCap : 1) },
    capCpu(seconds: number, rate: number) {
      capUntil = realSeconds + seconds
      cpuCap = rate
    },
    get view() {
      const active = realSeconds < slowUntil
      const phase = active ? anchor ? 'drawing' : 'grace' : spent > 0 ? 'recovering' : 'normal'
      return { realSeconds, gameSeconds, spent, rate: active ? drawingRate(spent) : 1, phase } as const
    },
    reset(now?: number) {
      last = now
      realSeconds = gameSeconds = delivered = spent = cpuSeconds = capUntil = 0
      cpuCap = 1
      finishDrawing()
    },
    suspend(now?: number) {
      if (now !== undefined) advance(now)
      last = undefined
    },
    resume(now: number) { last = now },
    tick(now: number) {
      advance(now)
      const dt = gameSeconds - delivered
      delivered = gameSeconds
      return dt
    },
    inkStart(now: number, x: number, y: number) {
      advance(now)
      anchor = { x, y }
      renewGrace()
    },
    inkMove(now: number, x: number, y: number) {
      if (!anchor || Math.hypot(x - anchor.x, y - anchor.y) < motionPixels) return
      advance(now)
      anchor = { x, y }
      renewGrace()
    },
    inkEnd(now: number) {
      advance(now)
      // Releasing an already stationary pen must not restart slow motion.
      if (anchor && realSeconds < slowUntil) renewGrace()
      anchor = undefined
    },
    release(now: number) {
      advance(now)
      finishDrawing()
    },
    finish() {
      finishDrawing()
      spent = 0
      capUntil = 0
    },
  }
}
