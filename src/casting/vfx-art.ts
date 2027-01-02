import * as T from 'three'
import { visualRandom, type BaseVisual, type VisualProfile } from './vfx-profile.ts'

const kinds: Record<BaseVisual, number> = { fire: 0, water: 1, wind: 2, earth: 3, neutral: 4 }

const vertexShader = /* glsl */ `
  uniform float time, seed, drift, kind, detail;
  varying vec3 local, facing, eye;
  void main() {
    local = position;
    vec3 n = normalize(normal);
    vec3 p = position;
    if (kind < .5) {
      float flame = sin(p.y * 7. + p.x * 5. - time * 20. + seed);
      p += n * flame * (.085 + drift * .20);
      p.z += max(0., p.z + .4) * (.44 + .19 * flame);
    } else if (kind < 1.5) {
      float water = sin(p.x * 6. + p.z * 7. + time * 7. + seed) * cos(p.y * 8. - time * 6.);
      p += n * water * (.05 + drift * .14);
    } else if (kind < 2.5) {
      p += n * sin(time * 11. + p.x * 8. + seed) * drift * .08;
    }
    vec4 view = modelViewMatrix * vec4(p, 1.);
    eye = normalize(-view.xyz);
    facing = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * view;
  }
`

const fragmentShader = /* glsl */ `
  uniform float time, seed, drift, kind, power, charge, detail;
  varying vec3 local, facing, eye;
  void main() {
    vec3 n = normalize(facing);
    vec3 toEye = normalize(eye);
    float lit = max(0., dot(n, normalize(vec3(-.45, .82, .68))));
    float rim = pow(1. - abs(dot(n, toEye)), 2.);
    vec3 p = local;
    vec3 col;
    float alpha = 1.;
    if (kind < .5) {
      float spiral = sin(atan(p.y, p.x) * 3. + p.z * 11. + time * 18. + seed);
      float tongues = spiral * .53 + sin(p.z * 18. - p.y * 7. + time * 13.) * .23;
      float heat = smoothstep(-.5, .67, tongues + .12 * lit);
      col = mix(vec3(.65,.035,.006), vec3(1.,.42,.018), heat);
      col = mix(col, vec3(1.,.89,.43), smoothstep(.67,.98,heat) * .86);
      alpha = (.58 + .38 * heat) * (1. - .38 * rim);
    } else if (kind < 1.5) {
      // Moving environment highlights simulate reflection on curved water with no second scene pass.
      vec3 nr = normalize(n + .12 * vec3(sin(p.y * 13. + time * 9.),
        cos(p.x * 12. - time * 7.), sin(p.z * 14. + time * 6.)));
      vec3 reflected = reflect(-toEye, nr);
      float glint = pow(max(dot(reflected, normalize(vec3(-.5,.74,.56))),0.), 35.);
      float band = smoothstep(.52,.93,sin(reflected.y * 7. - reflected.x * 2. + time * 1.7));
      float caustic = pow(.5 + .5 * sin(14. * p.x + 7. * p.y + time * 6.) *
        sin(11. * p.z - 9. * p.y - time * 5.), 7.);
      col = mix(vec3(.015,.09,.19),vec3(.13,.46,.57), .22 * lit + rim * .65);
      col = mix(col,vec3(.73,.94,.98), clamp(glint + band * .52 + caustic * .26 * detail, 0., .94));
      alpha = .55 + rim * .29 + glint * .14;
    } else if (kind < 2.5) {
      float stream = pow(.5 + .5 * sin(p.x * 7. + p.y * 27. + time * 19.), 6.);
      col = mix(vec3(.14,.66,.52), vec3(.87,1.,.96), clamp(rim * .65 + lit * .38 + stream * .72,0.,1.));
      alpha = .62 + stream * .34;
    } else if (kind < 3.5) {
      float layers = sin(p.x * 20. + sin(p.z * 13.) * 2. + p.y * 17.);
      float seam = smoothstep(.91,.99,cos(p.x * 8. + p.y * 7. + sin(p.z * 8.) * 2.4));
      float chipped = smoothstep(.22,.72,sin(p.z * 18. - p.y * 6.) * layers);
      col = mix(vec3(.16,.093,.057),vec3(.64,.44,.26), .22 + .7 * lit);
      col *= (.89 + chipped * .27) * (1. - seam * .66);
    } else if (kind < 4.5) {
      float circuit = pow(.5 + .5 * sin(p.y * 23. + p.x * 8. - time * 7. + seed), 10.);
      col = mix(vec3(.32,.24,.72),vec3(.83,.83,1.), rim * .63 + circuit * .34);
      alpha = .70 + rim * .23;
    } else {
      float shimmer = pow(.5 + .5 * sin(15. * p.x + 9. * p.y - time * 12.), 5.);
      col = mix(vec3(.16,.50,.62),vec3(.83,.98,1.), lit * .64 + shimmer * .28);
      alpha = .48 + lit * .39;
    }
    gl_FragColor = vec4(col * (.81 + power * .26 + charge * .10), alpha);
    #include <colorspace_fragment>
  }
`

const look = new T.ShaderMaterial({
  uniforms: {
    time: { value: 0 }, seed: { value: 0 }, drift: { value: 0 }, kind: { value: 0 },
    detail: { value: 1 }, power: { value: 0 }, charge: { value: 0 },
  },
  vertexShader, fragmentShader, transparent: true, depthWrite: false,
})

function crescent() {
  const shape = new T.Shape()
  shape.moveTo(-1.5, -.12)
  shape.bezierCurveTo(-.88, .96, .92, .95, 1.5, -.12)
  shape.bezierCurveTo(.60, .34, -.68, .37, -1.5, -.12)
  return new T.ExtrudeGeometry(shape, { depth: .12, bevelEnabled: true, bevelThickness: .044, bevelSize: .033, bevelSegments: 1, curveSegments: 20 })
}

function flameLicks() {
  const steps = 13, sides = 5
  const positions: number[] = [], index: number[] = []
  for (let lick = 0; lick < 4; lick++) {
    const start = positions.length / 3
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, angle = lick * Math.PI / 2 + t * 1.8
      const r = .45 + Math.sin(t * 2.45) * .65
      const plume = .31 * Math.sin(Math.PI * (.16 + t * .83)) * (1 - t * .65)
      for (let j = 0; j < sides; j++) {
        const turn = j / sides * Math.PI * 2
        const offset = r + Math.cos(turn) * plume
        positions.push(Math.cos(angle) * offset, Math.sin(angle) * offset,
          -.84 + t * (2.0 + .35 * Math.sin(lick * 2.3)) + Math.sin(turn) * plume)
        if (i) {
          const low = start + (i - 1) * sides, high = low + sides, right = (j + 1) % sides
          index.push(low + j, low + right, high + j, low + right, high + right, high + j)
        }
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

function stream(vertical: boolean) {
  const points = Array.from({ length: 35 }, (_, i) => {
    const t = i / 34 * Math.PI * 1.83
    const r = (vertical ? 1.01 : 1.13) + .045 * Math.sin(3 * t)
    return new T.Vector3(Math.cos(t) * r, Math.sin(t) * r * (vertical ? .88 : .46), Math.sin(t) * (vertical ? .36 : .73))
  })
  return new T.TubeGeometry(new T.CatmullRomCurve3(points), 32, vertical ? .077 : .046, 5)
}

function rock(seed: number) {
  const geometry = new T.IcosahedronGeometry(1, 1)
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
    const grain = Math.sin(x * 17 + y * 11 + z * 19 + seed) * .22
    position.setXYZ(i, x * (.94 + grain), y * (.83 + grain * .84) + x * .16, z * (1.16 + grain))
  }
  geometry.computeVertexNormals()
  return geometry
}

export function createVfxArt() {
  const sphere = new T.SphereGeometry(1, 20, 14)
  const core = new T.IcosahedronGeometry(1, 0)
  const arc = crescent()
  const tongues = flameLicks()
  const streams = [stream(true), stream(false)]
  const rocks = Array.from({ length: 5 }, (_, i) => rock(3.7 * i))
  const stone = look.clone()
  stone.transparent = false
  stone.depthWrite = true
  const coreFire = new T.MeshBasicMaterial({ color: '#fff1ad' })
  const coreNeutral = new T.MeshBasicMaterial({ color: '#b9abff', transparent: true, opacity: .75, depthWrite: false })
  const wire = new T.LineBasicMaterial({ color: '#d2c4ff', transparent: true, opacity: .80 })
  const wireGeometry = new T.EdgesGeometry(core)
  const airLine = new T.LineBasicMaterial({ color: '#d9fff0', transparent: true, opacity: .84 })
  const flow = new T.BufferGeometry().setFromPoints(Array.from({ length: 25 }, (_, i) => {
    const t = i / 24
    return new T.Vector3((t - .5) * 2.63, .025 + Math.sin(t * Math.PI) * .69, .18)
  }))
  const pool = new Map<BaseVisual, ReturnType<typeof make>[]>()
  function make(base: BaseVisual) {
    const group = new T.Group()
    group.name = `magic-${base}`
    const body = new T.Mesh(base === 'wind' ? arc : base === 'earth' ? rocks[0] : base === 'neutral' ? core : sphere, base === 'earth' ? stone : look)
    const ornaments = new T.Group()
    group.add(body, ornaments)
    let profile: VisualProfile
    let age = 0, charge = 0, tier = 1
    configure(body)
    function configure(mesh: T.Mesh, program = kinds[base]) {
      mesh.onBeforeRender = () => {
        const material = mesh.material as T.ShaderMaterial
        const u = material.uniforms
        u.kind.value = program
        u.time.value = age
        u.seed.value = (profile.seed % 997) * .083
        u.drift.value = profile.drift
        u.power.value = profile.power.strength
        u.charge.value = charge
        u.detail.value = tier
        material.uniformsNeedUpdate = true
      }
    }
    let inner: T.Mesh | undefined
    if (base === 'fire' || base === 'neutral') {
      inner = new T.Mesh(core, base === 'fire' ? coreFire : coreNeutral)
      inner.scale.setScalar(base === 'fire' ? .57 : .51)
      body.add(inner)
      if (base === 'neutral') {
        const cage = new T.LineSegments(wireGeometry, wire)
        cage.scale.set(1.34, 1.03, 1.13)
        ornaments.add(cage)
      }
      if (base === 'fire') {
        body.renderOrder = 1
        const flames = new T.Mesh(tongues, look)
        configure(flames)
        ornaments.add(flames)
      }
    } else if (base === 'water') {
      for (const geo of streams) {
        const ribbon = new T.Mesh(geo, look)
        configure(ribbon, 5)
        ornaments.add(ribbon)
      }
    } else if (base === 'wind') {
      ornaments.add(new T.Line(flow, airLine))
      const offset = new T.Line(flow, airLine)
      offset.scale.set(.69, .75, 1)
      offset.position.set(.02, -.19, .22)
      ornaments.add(offset)
    }

    return {
      group,
      init(next: VisualProfile) {
        profile = next
        if (base === 'earth') body.geometry = rocks[next.seed % rocks.length]
        group.scale.setScalar(1)
        group.quaternion.identity()
        group.visible = true
        body.rotation.set(0, 0, 0)
        ornaments.rotation.set(0, 0, 0)
      },
      step(seconds: number, forming: number, radius: number, quality: number, reduced: boolean) {
        age = seconds * (reduced ? .45 : 1)
        charge = forming
        tier = quality / 3
        const growth = .30 + .7 * forming ** .64
        const size = radius * profile.size * growth
        group.scale.set(size * profile.aspect, size / profile.aspect, size)
        const jitter = profile.drift * (reduced ? .05 : .17)
        if (base === 'fire') {
          body.scale.set(.79, .79, .87)
          ornaments.rotation.z = age * 7.8
          ornaments.scale.set(1.0 + jitter, 1.0 + jitter, 1.06)
          body.rotation.z = age * 4.8
          if (inner) inner.rotation.y = age * 2.8
        } else if (base === 'water') {
          body.rotation.set(.13 + age * .95, age * 1.55, Math.sin(age * 9) * jitter)
          ornaments.rotation.set(age * 2, age * -3.9, age * 1.7)
          ornaments.children[1].visible = quality > 0
        } else if (base === 'wind') {
          body.rotation.z = Math.sin(age * 12) * jitter * .65 - .15
          ornaments.rotation.z = body.rotation.z
          ornaments.children[1].visible = quality > 1 && !reduced
        } else if (base === 'earth') {
          body.rotation.set(age * 1.7, age * 2.1, .37 + age * .75 + Math.sin(age * 18) * jitter)
        } else {
          body.rotation.set(age * .94, age * 2.1, age * .78 + Math.sin(age * 11) * jitter)
          ornaments.rotation.set(age * -1.6, age * 1.8, .27 - age * .81)
        }
      },
    }
  }

  return {
    acquire(profile: VisualProfile) {
      const base = profile.base!
      const available = pool.get(base) ?? []
      pool.set(base, available)
      const visual = available.pop() ?? make(base)
      visual.init(profile)
      return { ...visual, dispose() {
        visual.group.removeFromParent()
        visual.group.visible = true
        if (available.length < 20) available.push(visual)
      } }
    },
    debris: { rock: rocks[2], crystal: core },
  }
}

export function variation(seed: number) {
  return visualRandom(seed ^ 0x91c5dec7)
}
