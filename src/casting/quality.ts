export const qualityModes = ['auto', 'ultra', 'high', 'medium', 'low'] as const
type Mode = typeof qualityModes[number]

export const qualityTiers = [
  { ratio: .68, decoration: .22, smoke: false, light: false, residual: .64 },
  { ratio: .82, decoration: .47, smoke: false, light: true, residual: .82 },
  { ratio: 1, decoration: .78, smoke: true, light: true, residual: 1 },
  { ratio: 1.15, decoration: 1, smoke: true, light: true, residual: 1 },
] as const

export function createQuality(initial: string | null) {
  let mode: Mode = qualityModes.find(value => initial === value) ?? 'auto'
  let automatic = 2
  let mean = 16.7, warm = 0, heavy = 0, light = 0, cooldown = 0
  function resetSample() { warm = heavy = light = mean = 0 }
  return {
    get mode() { return mode },
    get level() { return mode === 'auto' ? automatic : 4 - qualityModes.indexOf(mode) },
    select(next: string) {
      mode = qualityModes.find(value => next === value) ?? 'auto'
      resetSample()
    },
    resetSample,
    sample(ms: number) {
      if (mode !== 'auto' || ms <= 0) return
      if (ms > 1500 || !Number.isFinite(ms)) { resetSample(); return }
      ms = Math.min(ms, 140)
      warm += ms
      mean = mean ? mean + (ms - mean) * (1 - Math.exp(-ms / 550)) : ms
      if (warm < 2000) return
      cooldown = Math.max(0, cooldown - ms)
      heavy = mean > 27 ? heavy + ms : 0
      light = mean < 18 ? light + ms : 0
      if (cooldown) return
      const next = heavy >= 2200 ? Math.max(0, automatic - 1) : light >= 7500 ? Math.min(3, automatic + 1) : automatic
      if (next !== automatic) {
        automatic = next
        heavy = light = 0
        cooldown = 4500
      }
    },
  }
}

export function setupQuality(arena: HTMLElement, change: () => void) {
  const key = 'drawmagic.graphics'
  let initial: string | null = null
  try { initial = localStorage.getItem(key) } catch { /* Storage can be disabled. */ }
  const quality = createQuality(initial)
  const select = arena.querySelector<HTMLSelectElement>('#graphics-quality')!
  select.value = quality.mode
  select.addEventListener('change', () => {
    quality.select(select.value)
    try { localStorage.setItem(key, quality.mode) } catch { /* The current session still uses the choice. */ }
    change()
  })
  return quality
}
