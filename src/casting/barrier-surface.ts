import * as T from 'three'
import { barrierEffects as s, squareOutline, type BarrierOutline } from './barrier-effects-model.ts'

const count = s.impacts
const shared = `
  #define HITS ${count}
  uniform vec4 impacts[HITS];
  uniform vec2 dimensions;
  uniform float motion;
  varying vec2 surfaceUV;
`

const vertex = shared + `
  void main() {
    surfaceUV = uv;
    vec3 p = position;
    for (int i = 0; i < HITS; i++) {
      vec4 hit = impacts[i];
      float t = hit.z;
      vec2 delta = (uv - hit.xy) * dimensions;
      float dent = exp(-dot(delta, delta) * 7.5);
      float spring = t * 29.0 * exp(-t * 15.0) * cos(t * 16.0);
      p.z += motion * dent * spring * hit.w * 0.18;
    }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`

const fragment = shared + `
  uniform vec3 tint;
  uniform vec3 light;
  uniform vec3 hitColors[HITS];
  uniform vec2 corners[4];
  uniform float age;
  uniform float fade;
  uniform float damage;
  uniform float motif;
  void main() {
    vec2 uv = surfaceUV;
    vec2 q = uv - .5;
    float edge = min(.5 - abs(q.x), .5 - abs(q.y));
    float front = mix(-.045, .55, smoothstep(.13, .45, age));
    float formed = 1.0 - smoothstep(front - .018, front + .045, edge);
    float wave = (1.0 - smoothstep(.0, .049, abs(edge - front))) * (1.0 - smoothstep(.37, .50, age));
    float r = length(q * dimensions / min(dimensions.x, dimensions.y));
    float rings = 1.0 - smoothstep(.003, .012, min(abs(r - .26), abs(r - .31)));
    float angle = atan(q.y, q.x);
    float seal = pow(max(0.0, cos(angle * motif * 2.0)), 9.0) *
      (1.0 - smoothstep(.007, .031, abs(r - .345)));
    float opening = (age - .49) * 19.0;
    float completion = exp(-opening * opening);
    float boundary = 1.0 - smoothstep(.004, .028, edge);
    float glow = formed * (.067 + (rings + seal) * .052 + boundary * .13 + completion * .055);
    glow += wave * .25;
    vec3 rgb = mix(tint, light, .30 + completion * .22);
    for (int i = 0; i < 4; i++) {
      float corner = exp(-length((uv - corners[i]) * dimensions) * 19.0);
      glow += corner * (.20 + (1.0 - smoothstep(.12, .36, age)) * .51);
    }
    for (int i = 0; i < HITS; i++) {
      vec4 hit = impacts[i];
      float t = hit.z;
      float d = length((uv - hit.xy) * dimensions);
      float envelope = 1.0 - smoothstep(.14, .46, t);
      float core = exp(-d * d * (22.0 + t * 80.0)) * exp(-t * 8.0);
      float first = 1.0 - smoothstep(.014, .060, abs(d - (.12 + t * 4.0)));
      float second = (1.0 - smoothstep(.012, .043, abs(d - (.025 + max(0.0, t - .045) * 3.1)))) * smoothstep(.035, .09, t);
      float third = (1.0 - smoothstep(.010, .034, abs(d - (.03 + max(0.0, t - .095) * 2.45)))) * smoothstep(.085, .14, t);
      float flare = (core * .47 + (first * .32 + second * .22 + third * .13) * mix(.36, 1.0, motion)) * abs(hit.w) * envelope;
      rgb = mix(rgb, hitColors[i], clamp(flare * 2.0, 0.0, .86));
      glow += flare;
    }
    float leak = damage * boundary * (.033 + .035 * motion * sin(age * 17.0 + angle * 3.0));
    gl_FragColor = vec4(rgb, min(.71, glow + leak) * fade);
    #include <colorspace_fragment>
  }
`

const rimVertex = `
  attribute float progress;
  varying float pathT;
  void main() {
    pathT = progress;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const rimFragment = `
  uniform float age;
  uniform float fade;
  uniform float exitProgress;
  uniform vec3 light;
  varying float pathT;
  void main() {
    float head = smoothstep(.06, .37, age);
    float ink = 1.0 - smoothstep(head - .01, head + .014, pathT);
    float trail = (head - pathT) * 26.0;
    float runner = exp(-trail * trail) * (1.0 - smoothstep(.34, .47, age));
    float unwind = smoothstep(exitProgress - .10, exitProgress + .044, pathT);
    float release = (exitProgress - pathT) * 19.0;
    float spark = exp(-release * release) * exitProgress;
    gl_FragColor = vec4(light, (ink * .70 * unwind + runner * .42 + spark * .30) * fade);
    #include <colorspace_fragment>
  }
`

const pathSamples = 96
export function createBarrierSurface(geometry: T.PlaneGeometry) {
  const group = new T.Group()
  const look = {
    age: { value: 0 }, fade: { value: 0 }, motion: { value: 1 }, damage: { value: 0 }, motif: { value: 3 },
    tint: { value: new T.Color() }, light: { value: new T.Color() }, dimensions: { value: new T.Vector2() },
    corners: { value: Array.from({ length: 4 }, () => new T.Vector2()) },
    impacts: { value: Array.from({ length: count }, () => new T.Vector4(0, 0, 1, 0)) },
    hitColors: { value: Array.from({ length: count }, () => new T.Color()) },
  }
  const membrane = new T.ShaderMaterial({ uniforms: look, vertexShader: vertex, fragmentShader: fragment,
    depthWrite: false, transparent: true, side: T.DoubleSide })
  membrane.forceSinglePass = true
  const mesh = new T.Mesh(geometry, membrane)
  mesh.frustumCulled = false
  group.add(mesh)

  const rimPositions = new T.BufferAttribute(new Float32Array((pathSamples + 1) * 3), 3).setUsage(T.DynamicDrawUsage)
  const pathProgress = new T.BufferAttribute(new Float32Array(pathSamples + 1), 1).setUsage(T.DynamicDrawUsage)
  const rimGeometry = new T.BufferGeometry().setAttribute('position', rimPositions).setAttribute('progress', pathProgress)
  const exitProgress = { value: 0 }
  const rim = new T.Line(rimGeometry, new T.ShaderMaterial({
    vertexShader: rimVertex, fragmentShader: rimFragment, depthWrite: false, transparent: true,
    uniforms: { age: look.age, fade: look.fade, exitProgress, light: look.light },
  }))
  rim.frustumCulled = false
  rim.renderOrder = 2
  group.add(rim)

  const buffer = new Float32Array(s.cracks * 6)
  const cracks = new T.BufferAttribute(buffer, 3).setUsage(T.DynamicDrawUsage)
  const crackGeometry = new T.BufferGeometry().setAttribute('position', cracks)
  const lines = new T.LineSegments(crackGeometry, new T.LineBasicMaterial({ transparent: true, depthWrite: false }))
  lines.frustumCulled = false
  lines.renderOrder = 3
  group.add(lines)
  group.visible = false

  function setOutline(outline: BarrierOutline = squareOutline, width: number, height: number) {
    const path = outline.path
    rimPositions.setXYZ(0, path[0].x, path[0].y, .008)
    pathProgress.setX(0, 0)
    let length = 0
    const samples = Math.min(path.length, pathSamples)
    for (let i = 1; i <= samples; i++) {
      const p = path[Math.floor(i * path.length / samples) % path.length]
      length += Math.hypot((p.x - rimPositions.getX(i - 1)) * width, (p.y - rimPositions.getY(i - 1)) * height)
      rimPositions.setXYZ(i, p.x, p.y, .008)
      pathProgress.setX(i, length)
    }
    for (let i = 1; i <= samples; i++) pathProgress.setX(i, pathProgress.getX(i) / Math.max(length, .001))
    rimGeometry.setDrawRange(0, samples + 1)
    rimPositions.needsUpdate = pathProgress.needsUpdate = true
    outline.corners.forEach((p, i) => look.corners.value[i].set(p.x + .5, p.y + .5))
    group.scale.set(width, height, 1)
    look.dimensions.value.set(width, height)
  }

  return { group, look, exitProgress, setOutline, buffer, cracks, crackGeometry, lines, hits: new Float64Array(count),
    hitCount: 0, crackCount: 0, lastLeak: -Infinity }
}
