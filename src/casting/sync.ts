import type { Cast } from '../magic/analysis-queue.ts'
import type { Sheet } from '../parchment/sheet.ts'

export interface PaperArrival {
  sheet: Sheet
  x: number
  y: number
  width: number
  aspect: number
}

export function synchronizeCasts() {
  let pending = new WeakMap<Sheet, { result?: Cast }>()
  return {
    send(sheet: Sheet) {
      if (!pending.has(sheet)) pending.set(sheet, {})
    },
    accept(sheet: Sheet, cast: Cast) {
      const entry = pending.get(sheet)
      if (entry) entry.result ??= cast
    },
    read(sheet: Sheet) { return pending.get(sheet)?.result },
    finish(sheet: Sheet) { pending.delete(sheet) },
    reset() { pending = new WeakMap() },
  }
}
