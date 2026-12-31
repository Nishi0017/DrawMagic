import * as T from 'three'
import { fusionMagic, type BaseElement, type Element, type FusionElement } from '../magic/definitions.ts'
import { palette } from './settings.ts'

export function createVisuals() {
  const sphere = new T.SphereGeometry(1, 14, 9)
  const gem = new T.OctahedronGeometry(1)
  const stone = new T.DodecahedronGeometry(1)
  const flame = new T.ConeGeometry(1, 2, 7)
  const ring = new T.TorusGeometry(1, 0.053, 6, 32)
  const helix = new T.BufferGeometry().setFromPoints(Array.from({ length: 41 }, (_, i) => {
    const angle = i / 40 * Math.PI * 4
    return new T.Vector3(Math.cos(angle) * 0.86, Math.sin(angle) * 0.86, (i / 40 - 0.5) * 3)
  }))
  const bolt = new T.BufferGeometry().setFromPoints([
    [0, -.2, 1.5], [-.24, .1, .62], [.18, -.18, .28], [-.16, .2, -.4], [.12, .05, -1.5],
    [-.16, .2, -.4], [-.68, .35, -.8], [-.98, .24, -1.18],
  ].map(([x, y, z]) => new T.Vector3(x, y, z)))
  const fork = new T.BufferGeometry().setFromPoints([
    [-.24, .1, .62], [.42, .25, .5], [.64, .48, -.03], [1, .35, -.32],
  ].map(([x, y, z]) => new T.Vector3(x, y, z)))
  const looks = Object.fromEntries(Object.entries(palette).map(([key, set]) => [
    key,
    {
      color: new T.Color(set.hue),
      core: new T.MeshBasicMaterial({ color: set.light, toneMapped: false }),
      shell: new T.MeshBasicMaterial({
        color: set.hue, transparent: true, opacity: key === 'steam' || key === 'sand' ? 0.18
          : key === 'water' ? 0.38 : key === 'ice' ? 0.48 : 0.69,
        blending: T.AdditiveBlending, depthWrite: false, toneMapped: false,
      }),
      rock: new T.MeshStandardMaterial({ color: set.shadow, emissive: set.hue, emissiveIntensity: key === 'lava' ? 0.47 : 0.24,
        roughness: 0.92, flatShading: true }),
      filaments: new T.LineBasicMaterial({ color: set.light, toneMapped: false, transparent: true, opacity: 0.85 }),
    },
  ])) as Record<Element, {
    color: T.Color; core: T.MeshBasicMaterial; shell: T.MeshBasicMaterial; rock: T.MeshStandardMaterial; filaments: T.LineBasicMaterial
  }>

  function fusedProjectile(element: FusionElement, parts: T.Group, detail: boolean) {
    const look = looks[element]
    function mesh(geometry: T.BufferGeometry, material: T.Material, x: number, y: number, z: number) {
      const model = new T.Mesh(geometry, material)
      model.position.set(x, y, z)
      parts.add(model)
      return model
    }
    if (element === 'lightning') {
      const corona = new T.Line(bolt, look.filaments)
      corona.scale.set(1.1, 1.1, 1)
      parts.add(corona, new T.Line(fork, look.filaments))
      const branch = new T.Line(fork, looks[element].filaments)
      branch.rotation.z = 2.5
      parts.add(branch)
      mesh(gem, look.shell, 0, 0, -.26).scale.set(.28, .28, 1.44)
    } else if (element === 'ice') {
      mesh(gem, look.shell, 0, 0, 0).scale.set(.58, .65, 1.4)
      mesh(gem, look.core, 0, 0, 0).scale.set(.17, .19, 1.04)
      for (let i = 0; i < 3; i++) {
        const angle = i * Math.PI * 2 / 3
        const shard = mesh(gem, look.shell, Math.cos(angle) * .42, Math.sin(angle) * .42, .13)
        shard.scale.set(.27, .27, .81)
        shard.rotateY((i - 1) * .32)
      }
    } else if (element === 'plant') {
      parts.add(new T.Line(helix, look.filaments))
      const vine = new T.Line(helix, look.filaments)
      vine.rotation.z = Math.PI
      parts.add(vine)
      for (let i = 0; i < (detail ? 7 : 4); i++) {
        const angle = i * 1.8
        const leaf = mesh(gem, look.rock, Math.cos(angle) * .78, Math.sin(angle) * .78, (i - 2) * .34)
        leaf.scale.set(.35, .13, .52)
        leaf.rotation.z = angle
      }
    } else if (element === 'lava') {
      mesh(stone, look.rock, 0, 0, 0).scale.set(.82, .85, .97)
      for (let i = 0; i < (detail ? 6 : 3); i++) {
        const angle = i * 2.4
        const seam = mesh(gem, look.core, Math.cos(angle) * .69, Math.sin(angle) * .69, (i % 3 - 1) * .46)
        seam.scale.set(.11, .17, .34)
        seam.rotateZ(angle)
      }
    } else {
      const steam = element === 'steam'
      for (let i = 0; i < (detail ? 6 : 3); i++) {
        const angle = i * 2.4
        mesh(sphere, look.shell, Math.cos(angle) * .49, Math.sin(angle) * .49, (i % 3 - 1) * .54)
          .scale.set(.64, .52, .83)
      }
      for (let i = 0; i < (steam ? 4 : detail ? 14 : 7); i++) {
        const angle = i * 2.4
        const grain = mesh(steam ? sphere : gem, steam ? looks.water.shell : look.rock,
          Math.cos(angle) * (.5 + i % 3 * .21), Math.sin(angle) * (.5 + i % 3 * .21), (i % 5 - 2) * .4)
        grain.scale.set(.12, .12, steam ? .26 : .14)
      }
    }
  }

  function evolvedProjectile(element: Element, base: BaseElement, stage: number, parts: T.Group, detail: boolean) {
    const look = looks[element]
    const third = stage === 3
    const count = third ? detail ? 7 : 4 : detail ? 4 : 2
    if (base === 'fire') {
      const core = new T.Mesh(sphere, look.core)
      core.scale.set(.58, .58, third ? .88 : .65)
      parts.add(core)
      for (let i = 0; i < count; i++) {
        const angle = i * Math.PI * 2 / count
        const tongue = new T.Mesh(flame, third && i % 2 === 0 ? look.rock : look.shell)
        tongue.position.set(Math.cos(angle) * .52, Math.sin(angle) * .52, .48)
        tongue.scale.set(.52, third ? 1.38 : .98, .48)
        tongue.rotation.set(Math.PI / 2 + Math.cos(angle) * .35, Math.sin(angle) * .33, angle)
        parts.add(tongue)
      }
    } else if (base === 'water') {
      const body = new T.Mesh(sphere, look.shell)
      body.scale.set(third ? 1.2 : .82, third ? 1.03 : .72, third ? 1.74 : 1.12)
      parts.add(body)
      for (let i = 0; i < (third ? 3 : 2); i++) {
        const stream = new T.Line(helix, look.filaments)
        stream.rotation.z = i * Math.PI * 2 / (third ? 3 : 2)
        stream.scale.set(1, 1, third ? 1.22 : .82)
        parts.add(stream)
      }
      for (let i = 0; i < count; i++) {
        const drop = new T.Mesh(gem, look.shell)
        drop.position.set(Math.cos(i * 2.4), Math.sin(i * 2.4), (i % 4 - 1.5) * .59)
        drop.scale.set(.16, .2, .37)
        parts.add(drop)
      }
    } else if (base === 'wind') {
      for (let i = 0; i < (third ? 3 : 1); i++) {
        const vortex = new T.Line(helix, look.filaments)
        vortex.rotation.set(third ? (i - 1) * .37 : 0, 0, i * 2.1)
        vortex.scale.set(1.13, 1.13, third ? 1.16 : .86)
        parts.add(vortex)
      }
      for (let i = 0; i < count; i++) {
        const blade = new T.Mesh(gem, look.shell)
        blade.position.set(Math.cos(i * 2.4), Math.sin(i * 2.4), (i % 3 - 1) * .65)
        blade.scale.set(.12, .23, third ? .63 : .44)
        blade.rotation.y = (i % 3 - 1) * .35
        parts.add(blade)
      }
    } else {
      const rock = new T.Mesh(stone, look.rock)
      rock.scale.setScalar(third ? 1.26 : .98)
      parts.add(rock)
      for (let i = 0; i < count; i++) {
        const angle = i * 2.4
        const shard = new T.Mesh(i % 2 ? gem : stone, look.rock)
        shard.position.set(Math.cos(angle) * (third ? 1.42 : 1.03), Math.sin(angle) * (third ? 1.42 : 1.03), (i % 3 - 1) * .58)
        shard.scale.setScalar((third ? .34 : .22) + i % 3 * .075)
        shard.rotation.set(angle, i, i * .6)
        parts.add(shard)
      }
    }
  }

  function projectile(element: Element, detail: boolean, evolution?: { baseElement: BaseElement; stage: number }) {
    const look = looks[element]
    const group = new T.Group()
    const parts = new T.Group()
    group.add(parts)
    if (evolution && evolution.stage > 1) {
      evolvedProjectile(element, evolution.baseElement, evolution.stage, parts, detail)
      return { group, parts }
    }
    if (Object.hasOwn(fusionMagic, element)) {
      fusedProjectile(element as FusionElement, parts, detail)
      return { group, parts }
    }
    const core = new T.Mesh(element === 'earth' ? stone : element === 'wind' || element === 'neutral' ? gem : sphere,
      element === 'earth' ? look.rock : look.core)
    core.scale.setScalar(element === 'earth' ? 1 : element === 'fire' ? 0.62 : 0.51)
    parts.add(core)
    if (element === 'fire') {
      for (let i = 0; i < (detail ? 5 : 2); i++) {
        const angle = i * Math.PI * 2 / 5
        const tongue = new T.Mesh(flame, look.shell)
        tongue.position.set(Math.cos(angle) * 0.53, Math.sin(angle) * 0.53, 0.45)
        tongue.scale.set(0.46, 1.05, 0.44)
        tongue.rotation.x = Math.PI / 2 + Math.sin(angle) * 0.33
        parts.add(tongue)
      }
    } else if (element === 'water') {
      parts.add(new T.Mesh(sphere, look.shell))
      for (let i = 0; i < (detail ? 3 : 0); i++) {
        const drop = new T.Mesh(sphere, look.shell)
        const angle = i * Math.PI * 2 / 3
        drop.position.set(Math.cos(angle) * 0.94, Math.sin(angle) * 0.94, 0.44)
        drop.scale.set(0.2, 0.2, 0.39)
        parts.add(drop)
      }
    } else if (element === 'wind') {
      parts.add(new T.Line(helix, look.filaments))
      const spiral = new T.Line(helix, look.filaments)
      spiral.rotation.z = Math.PI
      if (detail) parts.add(spiral)
    } else if (element === 'earth') {
      for (let i = 0; i < (detail ? 3 : 0); i++) {
        const shard = new T.Mesh(gem, look.rock)
        shard.scale.setScalar(0.23)
        const angle = i * Math.PI * 2 / 3
        shard.position.set(Math.cos(angle) * 1.1, Math.sin(angle) * 1.1, 0.36)
        parts.add(shard)
      }
    } else {
      const orbit = new T.Mesh(ring, look.shell)
      orbit.rotation.y = Math.PI / 4
      parts.add(orbit)
      const second = new T.Mesh(ring, look.shell)
      second.rotation.x = Math.PI / 4
      if (detail) parts.add(second)
    }
    return { group, parts }
  }
  return { looks, projectile, sphere, gem, ring }
}
