export const rangeSettings = {
  target: { x: 0, y: 1.55, z: -8 },
  camera: { x: 0, y: 2.15, z: 6.8 },
  floorClearance: 0.32,
  approachHeight: 3.85,
  sideLimit: 3.1,
  flightSeconds: 0.77,
  laserSeconds: 0.27,
  barrierSeconds: 1.25,
  sigilWindup: 0.16,
  sigilSeconds: 0.66,
  penetrationDistance: 3.2,
  shotLimit: 12,
  concurrentShots: 48,
  effectLimit: 96,
  particleLimit: 360,
  sigilLimit: 5,
} as const

export const palette = {
  fire: { hue: '#ff7737', light: '#ffe0a2', shadow: '#b53b20' },
  water: { hue: '#40c7ff', light: '#bdffff', shadow: '#216db1' },
  wind: { hue: '#7feaca', light: '#e1fff4', shadow: '#1c9c99' },
  earth: { hue: '#eab369', light: '#ffe3a8', shadow: '#99613d' },
  neutral: { hue: '#ce9eff', light: '#f5e8ff', shadow: '#795cbf' },
} as const
