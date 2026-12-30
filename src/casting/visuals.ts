import * as T from 'three'
import type { Element } from '../magic/definitions.ts'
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
  const looks = Object.fromEntries(Object.entries(palette).map(([key, set]) => [
    key,
    {
      color: new T.Color(set.hue),
      core: new T.MeshBasicMaterial({ color: set.light, toneMapped: false }),
      shell: new T.MeshBasicMaterial({
        color: set.hue, transparent: true, opacity: key === 'water' ? 0.38 : 0.69,
        blending: T.AdditiveBlending, depthWrite: false, toneMapped: false,
      }),
      rock: new T.MeshStandardMaterial({ color: set.shadow, emissive: set.hue, emissiveIntensity: 0.24,
        roughness: 0.92, flatShading: true }),
      filaments: new T.LineBasicMaterial({ color: set.light, toneMapped: false, transparent: true, opacity: 0.85 }),
    },
  ])) as Record<Element, {
    color: T.Color; core: T.MeshBasicMaterial; shell: T.MeshBasicMaterial; rock: T.MeshStandardMaterial; filaments: T.LineBasicMaterial
  }>

  function projectile(element: Element, detail: boolean) {
    const look = looks[element]
    const group = new T.Group()
    const parts = new T.Group()
    group.add(parts)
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
    return { group, parts, core }
  }
  return { looks, projectile, sphere, gem, ring }
}
