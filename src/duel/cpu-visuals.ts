import * as T from 'three'
import { palette } from '../casting/settings.ts'
import { cpuSettings } from './cpu-recipes.ts'
import type { CpuView } from './cpu.ts'

export function createCpuVisuals(scene: T.Scene) {
  const ink = document.createElement('canvas')
  ink.width = 360
  ink.height = 300
  const ctx = ink.getContext('2d')!
  const texture = new T.CanvasTexture(ink)
  texture.colorSpace = T.SRGBColorSpace
  const material = new T.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, toneMapped: false,
  })
  const { width, x, y, z } = cpuSettings.display
  const plane = new T.Mesh(new T.PlaneGeometry(width, width / (ink.width / ink.height)), material)
  plane.visible = false
  scene.add(plane)
  const offset = new T.Vector3(x, y, z)
  function place(wizard: T.Object3D) {
    plane.position.copy(offset).applyQuaternion(wizard.quaternion).add(wizard.position)
  }
  let lastSheet: CpuView['sheet'], lastProgress = -1

  function draw(view: CpuView, progress: number) {
    if (view.sheet === lastSheet && lastProgress === progress) return
    lastSheet = view.sheet
    lastProgress = progress
    ctx.clearRect(0, 0, ink.width, ink.height)
    ctx.lineCap = ctx.lineJoin = 'round'
    for (const [index, stroke] of view.sheet!.strokes.entries()) {
      const points = stroke.points
      const length = Math.min(points.length - 1, (progress * view.sheet!.strokes.length - index) * (points.length - 1))
      if (length <= 0) break
      const color = palette[view.recipe!.strokes[index].element]
      ctx.beginPath()
      ctx.moveTo(points[0].x, points[0].y)
      const full = Math.floor(length)
      for (let i = 1; i <= full; i++) ctx.lineTo(points[i].x, points[i].y)
      if (full < points.length - 1) {
        const a = points[full], b = points[full + 1], t = length - full
        ctx.lineTo(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
      }
      ctx.shadowBlur = 12
      ctx.shadowColor = color.hue
      ctx.strokeStyle = color.hue
      ctx.lineWidth = 8
      ctx.stroke()
      ctx.shadowBlur = 0
      ctx.strokeStyle = color.light
      ctx.lineWidth = 3.3
      ctx.stroke()
    }
    texture.needsUpdate = true
  }

  return {
    center: plane.position,
    place,
    width,
    aspect: ink.width / ink.height,
    reset() {
      plane.visible = false
      lastSheet = null
    },
    update(view: CpuView, wizard: T.Object3D, camera: T.Camera) {
      const visible = view.sheet && ['draw', 'analyze', 'charge', 'release', 'failed'].includes(view.phase)
      plane.visible = Boolean(visible)
      if (!visible) return
      place(wizard)
      plane.quaternion.copy(camera.quaternion)
      const progress = view.phase === 'draw' ? Math.floor(view.progress * 120) / 120 : 1
      draw(view, progress)
      material.color.set(view.phase === 'failed' ? '#4b475c' : '#ffffff')
      material.opacity = view.phase === 'release' || view.phase === 'failed' ? 1 - view.progress
        : view.phase === 'charge' ? .76 + .24 * view.progress : .86
      plane.scale.setScalar(view.phase === 'charge' ? 1 + .07 * view.progress
        : view.phase === 'release' ? 1.07 + .10 * view.progress : 1)
    },
  }
}
