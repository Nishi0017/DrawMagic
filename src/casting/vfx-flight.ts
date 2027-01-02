import * as T from 'three'
import { palette } from './settings.ts'
import type { VisualProfile } from './vfx-profile.ts'

const segments = 10
const shader = new T.ShaderMaterial({
  uniforms: { hue: { value: new T.Color() }, time: { value: 0 }, flow: { value: 0 } },
  side: T.DoubleSide, transparent: true, depthWrite: false,
  vertexShader: /* glsl */ `
    varying vec2 coord;
    void main() {
      coord = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 hue;
    uniform float time, flow;
    varying vec2 coord;
    void main() {
      float edge = 1. - abs(coord.y * 2. - 1.);
      float striation = sin(coord.y * (21. + flow * 9.) + coord.x * 10. + time * 23.);
      float run = pow(edge,.65) * pow(1. - coord.x,1.5);
      float grain = .51 + .49 * smoothstep(-.38,.75,striation);
      gl_FragColor = vec4(hue * (.80 + edge * .36), run * grain * (.35 + flow * .17));
      #include <colorspace_fragment>
    }
  `,
})

export function createTrailPool(scene: T.Scene) {
  const pool: { mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>; points: T.BufferAttribute }[] = []
  const center = new T.Vector3(), previous = new T.Vector3(), tangent = new T.Vector3()
  const eye = new T.Vector3(), axis = new T.Vector3()
  function make() {
    const geometry = new T.BufferGeometry()
    const points = new T.BufferAttribute(new Float32Array(segments * 6), 3).setUsage(T.DynamicDrawUsage)
    geometry.setAttribute('position', points)
    const uv: number[] = [], index: number[] = []
    for (let i = 0; i < segments; i++) {
      uv.push(i / (segments - 1), 0, i / (segments - 1), 1)
      if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2)
    }
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geometry.setIndex(index)
    const mesh = new T.Mesh(geometry, shader)
    mesh.frustumCulled = false
    return { mesh, points }
  }
  return (profile: VisualProfile) => {
    const entry = pool.pop() ?? make()
    const { mesh, points } = entry
    const hue = new T.Color(profile.base === 'water' ? '#8ad4e5' : palette[profile.element].hue)
    let time = 0
    mesh.onBeforeRender = () => {
      shader.uniforms.hue.value.copy(hue)
      shader.uniforms.time.value = time
      shader.uniforms.flow.value = profile.base === 'water' ? .9 : profile.base === 'wind' ? .65 : .4
      shader.uniformsNeedUpdate = true
    }
    mesh.visible = false
    scene.add(mesh)
    return {
      step(age: number, radius: number, camera: T.Camera, sample: (age: number, point: T.Vector3) => void) {
        time = age
        mesh.visible = age > .016
        sample(age, previous)
        for (let i = 0; i < segments; i++) {
          const t = i / (segments - 1)
          sample(Math.max(0, age - t * profile.trail), center)
          if (i) {
            tangent.subVectors(previous, center)
            if (tangent.lengthSq() <= 1e-7) tangent.set(0, 0, 1)
            eye.subVectors(camera.position, center)
            axis.crossVectors(tangent, eye).normalize()
          } else {
            axis.set(1, 0, 0).applyQuaternion(camera.quaternion)
          }
          const width = radius * (.57 + profile.power.strength * .24) * (1 - t * .91)
          points.setXYZ(i * 2, center.x - axis.x * width, center.y - axis.y * width, center.z - axis.z * width)
          points.setXYZ(i * 2 + 1, center.x + axis.x * width, center.y + axis.y * width, center.z + axis.z * width)
          previous.copy(center)
        }
        points.needsUpdate = true
      },
      dispose() {
        mesh.removeFromParent()
        mesh.onBeforeRender = () => {}
        if (pool.length < 30) pool.push(entry)
        else mesh.geometry.dispose()
      },
    }
  }
}
