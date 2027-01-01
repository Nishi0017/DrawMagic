const palettes = [
  ['#f2dfb5', '#c79e6e', '#855534'],
  ['#efdab8', '#c39a75', '#825239'],
  ['#f2e1bb', '#caaa75', '#876039'],
  ['#f0ddb9', '#c9a579', '#905a36'],
  ['#f2e2c3', '#bf9675', '#83583c'],
]

export function visualRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export function makePaperSkins() {
  return palettes.map(([light, tan, edge], index) => {
    const random = visualRandom(1987 + index * 71411)
    const tile = document.createElement('canvas')
    const width = tile.width = 720
    const height = tile.height = 760
    const ctx = tile.getContext('2d')!
    const base = ctx.createRadialGradient(width * .49, height * .47, width * .13, width * .49, height * .47, width * .75)
    base.addColorStop(0, light)
    base.addColorStop(.68, tan)
    base.addColorStop(1, edge)
    ctx.fillStyle = base
    ctx.fillRect(0, 0, width, height)
    for (let i = 0; i < 68; i++) {
      const x = random() * width, y = random() * height
      const r = 21 + random() * 150
      const wash = ctx.createRadialGradient(x, y, 2, x, y, r)
      const border = Math.min(x, width - x, y, height - y) < 65
      wash.addColorStop(0, random() < .33 ? '#fff7d944' : border ? '#70371c3b' : '#8e55231a')
      wash.addColorStop(1, 'transparent')
      ctx.fillStyle = wash
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
    }
    const flecks = ctx.getImageData(0, 0, width, height)
    for (let i = 0; i < flecks.data.length; i += 4) {
      const noise = (random() - .5) * 22
      flecks.data[i] += noise
      flecks.data[i + 1] += noise
      flecks.data[i + 2] += noise
    }
    ctx.putImageData(flecks, 0, 0)
    ctx.lineWidth = .65
    for (let i = 0; i < 3800; i++) {
      const x = random() * width, y = random() * height
      ctx.strokeStyle = random() < .45 ? '#623d2430' : '#fff3ce4c'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + 2, y - 2 * random(), x + random() * 8, y + random() * 2 - 1)
      ctx.stroke()
    }
    for (let i = 0; i < 2; i++) {
      const y = 80 + i * 300 + random() * 200
      const fold = ctx.createLinearGradient(0, y - 15, 0, y + 15)
      fold.addColorStop(0, 'transparent')
      fold.addColorStop(.47, '#75513912')
      fold.addColorStop(.55, '#fff6cf47')
      fold.addColorStop(1, 'transparent')
      ctx.save()
      ctx.setTransform(1, (random() - .5) * .23, 0, 1, 0, 0)
      ctx.fillStyle = fold
      ctx.fillRect(0, y - 15, width, 30)
      ctx.restore()
    }
    const rim = ctx.createLinearGradient(0, 0, 0, height)
    rim.addColorStop(0, '#4a201473')
    rim.addColorStop(.035, 'transparent')
    rim.addColorStop(.96, 'transparent')
    rim.addColorStop(1, '#4a201473')
    ctx.fillStyle = rim
    ctx.fillRect(0, 0, width, height)
    // Worn inscriptions assembled from original angular pen gestures.
    for (const side of [0, 1]) {
      for (let i = 0; i < 22; i++) {
        const x = 34 + i * 30 + random() * 5, y = (side ? height - 36 : 34) + (random() - .5) * 5
        ctx.strokeStyle = `rgba(82, 47, 32, ${.17 + random() * .29})`
        ctx.lineWidth = 1 + random() * .8
        ctx.beginPath()
        ctx.moveTo(x - 5, y + 5)
        ctx.lineTo(x + random() * 9 - 4, y - 8)
        ctx.lineTo(x + 5, y + random() * 9)
        if (random() < .75) {
          ctx.moveTo(x - 4, y)
          ctx.lineTo(x + 7, y - 3)
        }
        ctx.stroke()
      }
    }
    return tile
  })
}
