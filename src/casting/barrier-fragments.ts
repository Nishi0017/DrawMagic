import * as T from 'three'
import type { Point } from '../recognition/geometry.ts'
import { barrierEffects as s } from './barrier-effects-model.ts'

const vertexShader = `
  attribute vec3 barycentric;
  attribute float shade;
  varying vec3 facet;
  varying float tone;
  void main() {
    facet = barycentric;
    tone = shade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const fragmentShader = `
  uniform vec3 tint;
  uniform vec3 glint;
  uniform float opacity;
  varying vec3 facet;
  varying float tone;
  void main() {
    float seam = min(facet.x, min(facet.y, facet.z));
    float edge = 1.0 - smoothstep(.008, .055, seam);
    vec3 color = mix(tint, glint, .17 + edge * .66 + tone * .15);
    gl_FragColor = vec4(color, opacity * (.36 + tone * .26 + edge * .44));
    #include <colorspace_fragment>
  }
`

export function createBarrierFragments(scene: T.Scene) {
  const position = new T.Float32BufferAttribute(new Float32Array(s.shards * 9), 3).setUsage(T.DynamicDrawUsage)
  const barycentric = new T.Float32BufferAttribute(new Float32Array(s.shards * 9), 3)
  const shade = new T.Float32BufferAttribute(new Float32Array(s.shards * 3), 1).setUsage(T.DynamicDrawUsage)
  for (let i = 0; i < s.shards; i++) {
    barycentric.setXYZ(i * 3, 1, 0, 0)
    barycentric.setXYZ(i * 3 + 1, 0, 1, 0)
    barycentric.setXYZ(i * 3 + 2, 0, 0, 1)
  }
  const geometry = new T.BufferGeometry().setAttribute('position', position)
    .setAttribute('barycentric', barycentric).setAttribute('shade', shade)
  const opacity = { value: 0 }
  const tint = new T.Color(), glint = new T.Color()
  const material = new T.ShaderMaterial({
    uniforms: { tint: { value: tint }, glint: { value: glint }, opacity }, vertexShader, fragmentShader,
    transparent: true, side: T.DoubleSide, depthWrite: false,
  })
  material.forceSinglePass = true
  const mesh = new T.Mesh(geometry, material)
  mesh.visible = false
  mesh.frustumCulled = false
  mesh.renderOrder = 4
  scene.add(mesh)
  const cols = 4, rows = 3
  const grid = Array.from({ length: (cols + 1) * (rows + 1) }, () => new T.Vector2())
  const pieces = Array.from({ length: s.shards }, () => ({
    center: new T.Vector3(), a: new T.Vector3(), b: new T.Vector3(), c: new T.Vector3(),
    velocity: new T.Vector3(), spin: new T.Vector3(), lag: 0,
  }))
  const temp = new T.Vector3(), rotation = new T.Quaternion(), euler = new T.Euler()
  let start = -Infinity

  function piece(index: number, a: T.Vector2, b: T.Vector2, c: T.Vector2, hit: Point, sign: number, random: () => number) {
    const p = pieces[index]
    p.center.set((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, 0)
    p.a.set(a.x - p.center.x, a.y - p.center.y, 0)
    p.b.set(b.x - p.center.x, b.y - p.center.y, 0)
    p.c.set(c.x - p.center.x, c.y - p.center.y, 0)
    const x = p.center.x - hit.x, y = p.center.y - hit.y
    const length = Math.max(.18, Math.hypot(x, y))
    const kick = .6 + random() * 1.65
    p.velocity.set(x / length * kick, y / length * kick + .40, sign * (.38 + random() * 1.55))
    p.spin.set((random() - .5) * 18, (random() - .5) * 22, (random() - .5) * 14)
    p.lag = Math.min(.093, length * .041)
    const value = random()
    for (let j = 0; j < 3; j++) shade.setX(index * 3 + j, value)
  }

  return {
    clear() { start = -Infinity; mesh.visible = false },
    begin(now: number, face: { x: number; y: number; z: number; angle: number },
      width: number, height: number, local: Point, sign: number, color: T.Color, edge: T.Color, random: () => number) {
      start = now
      mesh.visible = false
      mesh.position.set(face.x, face.y, face.z)
      mesh.rotation.y = face.angle
      tint.copy(color)
      glint.copy(edge)
      for (let row = 0; row <= rows; row++) for (let col = 0; col <= cols; col++) {
        const x = col + (col === 0 || col === cols ? 0 : (random() - .5) * .61)
        const y = row + (row === 0 || row === rows ? 0 : (random() - .5) * .61)
        grid[row * (cols + 1) + col].set((x / cols - .5) * width, (y / rows - .5) * height)
      }
      const hit = { x: local.x * width, y: local.y * height }
      let i = 0
      for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
        const n = row * (cols + 1) + col
        const a = grid[n], b = grid[n + 1], c = grid[n + cols + 2], d = grid[n + cols + 1]
        if (random() < .5) {
          piece(i++, a, b, c, hit, sign, random)
          piece(i++, a, c, d, hit, sign, random)
        } else {
          piece(i++, a, b, d, hit, sign, random)
          piece(i++, b, c, d, hit, sign, random)
        }
      }
      shade.needsUpdate = true
    },
    update(now: number, reduced: boolean) {
      const elapsed = now - start
      mesh.visible = elapsed >= .040 && elapsed < s.break && !reduced
      if (!mesh.visible) return
      opacity.value = .78 * Math.min(1, (elapsed - .040) * 18) * (1 - (elapsed / s.break) ** 1.75)
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i], t = Math.max(0, elapsed - p.lag)
        rotation.setFromEuler(euler.set(p.spin.x * t, p.spin.y * t, p.spin.z * t))
        const x = p.center.x + p.velocity.x * t, y = p.center.y + p.velocity.y * t - 2.5 * t * t, z = p.velocity.z * t
        for (let j = 0; j < 3; j++) {
          temp.copy(j === 0 ? p.a : j === 1 ? p.b : p.c).applyQuaternion(rotation)
          position.setXYZ(i * 3 + j, temp.x + x, temp.y + y, temp.z + z)
        }
      }
      position.needsUpdate = true
    },
  }
}
