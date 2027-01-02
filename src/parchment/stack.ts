export function createPaperStack(count: number, random: () => number) {
  function pick(excluded: readonly number[]) {
    const available = Array.from({ length: count }, (_, i) => i).filter(i => !excluded.includes(i))
    return available[Math.floor(random() * available.length)]
  }

  let current: number
  let next: number
  let backing: number

  function reset() {
    current = pick([])
    next = pick([current])
    backing = pick([current, next])
  }

  reset()
  return {
    get current() { return current },
    get next() { return next },
    get backing() { return backing },
    advance() {
      current = next
      next = backing
      backing = pick([current, next])
    },
    reset,
  }
}
