export const castingTiming = {
  travel: 250,
  minimum: 400,
  complexityMs: 5,
  dissolveMin: 80,
  dissolveExtra: 100,
  minimumVisibleDissolve: .12,
  fallbackDissolve: .55,
  minimumInk: 60,
  release: 200,
  failure: 160,
  analysisTimeout: 3000,
} as const

export function castTime(complexity: number) {
  return castingTiming.minimum + Math.min(100, Math.max(0, complexity)) * castingTiming.complexityMs
}

export function createCastTimeline(start: number) {
  const travelEnd = start + castingTiming.travel
  let dissolveEnd: number | undefined
  let dissolveVisible = false
  let inkSince: number | undefined
  let resultSince: number | undefined
  let finished = false

  return {
    step(now: number, result?: { complexity: number; success: boolean }) {
      if (finished) return { phase: 'done', progress: 1 } as const
      if (result) resultSince ??= now
      if (now < travelEnd) return { phase: 'travel', progress: (now - start) / castingTiming.travel } as const
      dissolveEnd ??= travelEnd + castingTiming.dissolveMin
        + (result ? (castTime(result.complexity) - castingTiming.minimum) * castingTiming.dissolveExtra / 500 : 0)
      if (now < dissolveEnd) {
        const progress = (now - travelEnd) / (dissolveEnd - travelEnd)
        dissolveVisible ||= progress >= castingTiming.minimumVisibleDissolve
        return { phase: 'dissolve', progress } as const
      }
      if (!dissolveVisible) {
        // A late frame must show an actual paper edge dissolving before the paper can disappear.
        dissolveVisible = true
        return { phase: 'dissolve', progress: castingTiming.fallbackDissolve } as const
      }
      inkSince ??= now
      const chargeSince = Math.max(inkSince, resultSince ?? inkSince)
      const earliest = Math.max(chargeSince + castingTiming.minimumInk,
        start + castTime(result?.complexity ?? 0))
      const progress = Math.min(1, (now - chargeSince) / (earliest - chargeSince))
      if (now >= earliest && (result || now - start >= castingTiming.analysisTimeout)) {
        return { phase: result?.success ? 'ready' : 'failed', progress } as const
      }
      return { phase: 'ink', progress } as const
    },
    finish() { finished = true },
  }
}
