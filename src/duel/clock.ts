export function createDuelClock() {
  let last: number | undefined
  let seconds = 0
  return {
    get seconds() { return seconds },
    reset() { last = undefined; seconds = 0 },
    suspend() { last = undefined },
    tick(now: number) {
      const dt = last === undefined ? 0 : Math.max(0, (now - last) / 1000)
      last = now
      seconds += dt
      return dt
    },
  }
}
