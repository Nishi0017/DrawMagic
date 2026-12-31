import * as T from 'three'
import { rangeSettings as s } from './settings.ts'

type Particle = {
  point: T.Vector3
  motion: T.Vector3
  color: T.Color
  age: number
  life: number
  gravity: number
}

export function createParticles(scene: T.Scene) {
  const geometry = new T.BufferGeometry()
  const positions = new T.BufferAttribute(new Float32Array(s.particleLimit * 3), 3).setUsage(T.DynamicDrawUsage)
  const colors = new T.BufferAttribute(new Float32Array(s.particleLimit * 3), 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('color', colors)
  geometry.setDrawRange(0, 0)
  const sprites = document.createElement('canvas')
  sprites.width = sprites.height = 32
  const ctx = sprites.getContext('2d')!
  const glow = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
  glow.addColorStop(0, '#ffffff')
  glow.addColorStop(0.34, '#ffffffd0')
  glow.addColorStop(1, '#ffffff00')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 32, 32)
  const cloud = new T.Points(geometry, new T.PointsMaterial({
    vertexColors: true, size: 0.135, map: new T.CanvasTexture(sprites), transparent: true,
    depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
  }))
  cloud.frustumCulled = false
  scene.add(cloud)
  const live: Particle[] = []
  const pool: Particle[] = []

  return {
    get active() { return live.length > 0 },
    clear() {
      for (const particle of live) pool.push(particle)
      live.length = 0
      geometry.setDrawRange(0, 0)
    },
    burst(origin: T.Vector3, color: T.Color, count: number, spread: number, lift: number,
      gravity: number, life: number, inward = false) {
      for (let i = 0; i < count && live.length < s.particleLimit; i++) {
        const particle = pool.pop() ?? {
          point: new T.Vector3(), motion: new T.Vector3(), color: new T.Color(),
          age: 0, life: 0, gravity: 0,
        }
        const angle = Math.random() * Math.PI * 2
        const radial = spread * (0.38 + Math.random() * 0.62)
        particle.point.copy(origin)
        particle.motion.set(Math.cos(angle) * radial, (Math.random() - 0.35) * radial + lift, Math.sin(angle) * radial)
        particle.color.copy(color).multiplyScalar(0.65 + Math.random() * 0.5)
        particle.age = 0
        particle.life = life * (0.72 + Math.random() * 0.34)
        particle.gravity = gravity
        if (inward) {
          particle.point.addScaledVector(particle.motion, particle.life)
          particle.motion.negate()
        }
        live.push(particle)
      }
    },
    step(dt: number) {
      for (let i = live.length - 1; i >= 0; i--) {
        const p = live[i]
        p.age += dt
        if (p.age >= p.life) {
          pool.push(p)
          live[i] = live[live.length - 1]
          live.pop()
          continue
        }
        p.motion.y += p.gravity * dt
        p.point.addScaledVector(p.motion, dt)
        if (p.point.y < 0.08) {
          p.point.y = 0.08
          p.motion.multiplyScalar(0.65)
          p.motion.y = Math.abs(p.motion.y) * 0.3
        }
        const fade = Math.pow(1 - p.age / p.life, 0.65)
        positions.setXYZ(i, p.point.x, p.point.y, p.point.z)
        colors.setXYZ(i, p.color.r * fade, p.color.g * fade, p.color.b * fade)
      }
      geometry.setDrawRange(0, live.length)
      positions.needsUpdate = colors.needsUpdate = true
    },
  }
}
