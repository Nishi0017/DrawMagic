// Bend the lower edge around a horizontal cylinder and draw the front and back
// in order. The flat area and the fold sample the same paper bitmap.
export function paintCurl(output: HTMLCanvasElement, front: HTMLCanvasElement, distance: number) {
  const ctx = output.getContext('2d')!
  const { width, height } = front
  ctx.clearRect(0, 0, width, height)
  if (distance <= 0) {
    ctx.drawImage(front, 0, 0)
    return
  }

  const angle = 2.85
  const length = Math.min(height * 0.83, distance / (1 - Math.sin(angle) / angle))
  const crease = Math.floor(height - length)
  const radius = (height - crease) / angle

  if (crease > 0) {
    ctx.drawImage(front, 0, 0, width, crease, 0, 0, width, crease)
  }
  const shadow = ctx.createLinearGradient(0, crease - radius, 0, crease)
  shadow.addColorStop(0, 'transparent')
  shadow.addColorStop(1, '#42221870')
  ctx.fillStyle = shadow
  ctx.fillRect(0, crease - radius, width, radius)

  const step = Math.max(1, Math.round(height / 175))
  for (let row = crease; row < height; row += step) {
    const end = Math.min(height, row + step)
    const a = (row - crease) / radius
    const b = (end - crease) / radius
    const top = crease + Math.min(Math.sin(a), Math.sin(b)) * radius
    const stripHeight = Math.abs(Math.sin(b) - Math.sin(a)) * radius + 1.1
    const inset = (1 - Math.cos(a)) * Math.min(width * 0.033, radius * 0.28)
    const stripWidth = width - inset * 2
    ctx.drawImage(front, 0, row, width, end - row, inset, top, stripWidth, stripHeight)
    if (a > Math.PI / 2) {
      const brightness = 0.75 + Math.abs(Math.cos(a)) * 0.22
      ctx.fillStyle = `rgba( ${Math.round(231 * brightness)}, ${Math.round(192 * brightness)}, ${Math.round(143 * brightness)}, 0.96)`
    } else {
      ctx.fillStyle = `rgba(73, 40, 24, ${(1 - Math.cos(a)) * 0.26})`
    }
    ctx.fillRect(inset, top, stripWidth, stripHeight)
  }
}
