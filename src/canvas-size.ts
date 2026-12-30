export function canvasSize(cssWidth: number, cssHeight: number, devicePixelRatio: number) {
  const pixelRatio = Math.min(devicePixelRatio, 2)
  return {
    width: Math.round(cssWidth * pixelRatio),
    height: Math.round(cssHeight * pixelRatio),
    pixelRatio,
  }
}
