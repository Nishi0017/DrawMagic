import type { PaperActivation } from '../magic/combat.ts'
import type { Cast } from '../magic/analysis-queue.ts'
import type { Sheet } from '../parchment/sheet.ts'

export interface PaperArrival {
  sheet: Sheet
  x: number
  y: number
  width: number
  aspect: number
  waiting: boolean
  color?: string
  activation?: PaperActivation
}

export function synchronizeCasts(launch: (cast: Cast, arrival: PaperArrival) => void) {
  const pending = new WeakMap<Sheet, { cast?: Cast; arrival?: PaperArrival; played?: boolean }>()
  function sync(sheet: Sheet, cast?: Cast, arrival?: PaperArrival) {
    const entry = pending.get(sheet) ?? {}
    if (entry.played) return
    if (cast) entry.cast = cast
    if (arrival) {
      entry.arrival = arrival
      arrival.waiting = !entry.cast
    }
    pending.set(sheet, entry)
    if (entry.cast && entry.arrival) {
      entry.played = true
      entry.arrival.waiting = false
      const activation = entry.cast.analysis?.magic.activation
      if (activation) entry.arrival.activation = activation
      launch(entry.cast, entry.arrival)
      delete entry.cast
      delete entry.arrival
    }
  }
  return {
    accept: (sheet: Sheet, cast: Cast) => sync(sheet, cast),
    arrive: (arrival: PaperArrival) => sync(arrival.sheet, undefined, arrival),
  }
}
