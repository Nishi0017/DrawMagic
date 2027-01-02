import * as T from 'three'
import { palette } from './settings.ts'
import { qualityTiers } from './quality.ts'
import { variation } from './vfx-art.ts'
import { vfxSettings, type BaseVisual, type VisualProfile } from './vfx-profile.ts'

type Tier = typeof qualityTiers[number]
type Event = 'hit' | 'fade'
type Chip = { at: T.Vector3; speed: T.Vector3; scale: number; time: number; life: number; twirl: number }
type Wave = { mesh: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>; age: number; end: number; radius: number }

export function createImpacts(scene: T.Scene, rock: T.BufferGeometry, crystal: T.BufferGeometry) {
  const lit = new T.PointLight('#fff4e1', 0, 4, 2)
  lit.visible = false
  scene.add(lit)
  const waveGeometry = new T.RingGeometry(.83, 1, 40)
  const waves: Wave[] = [], wavePool: Wave[] = []
  const cursor = new T.Object3D()
  const maxChips = 56
  const makeBatch = (geometry: T.BufferGeometry, color: string, matte = false) => {
    const mesh = new T.InstancedMesh(geometry, matte
      ? new T.MeshStandardMaterial({ color, roughness: .93, flatShading: true })
      : new T.MeshBasicMaterial({ color, transparent: true, opacity: .77, depthWrite: false }), maxChips)
    mesh.frustumCulled = false
    mesh.count = 0
    mesh.visible = false
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    scene.add(mesh)
    return { mesh, live: [] as Chip[], available: [] as Chip[] }
  }
  const droplet = new T.SphereGeometry(1, 7, 5)
  const batches = {
    fire: makeBatch(crystal,'#ff9b39'), water: makeBatch(droplet,'#b2e9f3'),
    wind: makeBatch(crystal,'#c1fff0'), earth: makeBatch(rock,'#998169',true),
    neutral: makeBatch(crystal,'#bcabff'), smoke: makeBatch(droplet,'#958471'),
  }
  const batchKinds = Object.keys(batches) as (keyof typeof batches)[]
  const batchList = Object.values(batches)
  const smokeMaterial = batches.smoke.mesh.material as T.MeshBasicMaterial
  smokeMaterial.opacity = .20
  let impulse = 0
  function wave(base: BaseVisual, at: T.Vector3, radius: number, life: number, horizontal = true) {
    if (waves.length >= vfxSettings.impacts) return
    const item = wavePool.pop() ?? { mesh: new T.Mesh(waveGeometry,
      new T.MeshBasicMaterial({ side: T.DoubleSide, transparent: true, depthWrite: false })), end: 0, radius: 0, age: 0 }
    item.age = 0
    item.end = life
    item.radius = radius
    item.mesh.position.copy(at)
    item.mesh.rotation.set(horizontal ? -Math.PI / 2 : .12, 0, 0)
    item.mesh.scale.setScalar(.10)
    item.mesh.material.color.set(palette[base].light)
    item.mesh.material.opacity = .55
    waves.push(item)
    scene.add(item.mesh)
  }

  function launchChips(kind: keyof typeof batches, at: T.Vector3, count: number, scale: number, spread: number, lift: number,
    life: number, rand: () => number, direction?: T.Vector3) {
    const { live, available } = batches[kind]
    for (let i = 0; i < count && live.length < maxChips; i++) {
      const chip = available.pop() ?? { at: new T.Vector3(), speed: new T.Vector3(), scale: 0, life: 0, time: 0, twirl: 0 }
      const angle = rand() * Math.PI * 2
      const speed = spread * (.4 + rand() * .7)
      chip.speed.set(Math.cos(angle) * speed, (rand() - .26) * spread + lift, Math.sin(angle) * speed)
      if (direction) chip.speed.addScaledVector(direction, -spread * .58)
      chip.at.copy(at)
      chip.scale = scale * (.41 + rand() * .89)
      chip.time = 0
      chip.life = life * (.72 + rand() * .28)
      chip.twirl = 3 + rand() * 8
      live.push(chip)
    }
  }

  return {
    get recoil() { return impulse },
    get active() { return lit.intensity > .004 || impulse > .001 || waves.length > 0 || batchList.some(b => b.live.length > 0) },
    flight(profile: VisualProfile, at: T.Vector3, forward: T.Vector3, radius: number, time: number, tier: Tier) {
      const base = profile.base!
      if (base === 'wind' || base === 'neutral' && tier.decoration < .4) return
      const random = variation(profile.seed ^ Math.floor(time * 1491))
      const count = 1 + Math.floor(profile.density * tier.decoration + profile.drift * tier.decoration)
      launchChips(base, at, count, radius * (base === 'water' ? .17 : .11), .44 + profile.drift, .05, .24, random, forward)
      if (tier.smoke && (base === 'earth' || base === 'fire')) {
        launchChips('smoke', at, 1, radius * .21, .31, .23, .32, random, forward)
      }
    },
    event(event: Event, profile: VisualProfile, at: T.Vector3, radius: number, tier: Tier, reduced: boolean, viewer: T.Vector3) {
      const base = profile.base!
      const { power } = profile
      const hit = event === 'hit'
      const random = variation(profile.seed)
      const life = vfxSettings.residue * tier.residual
      const intensity = (.60 + power.strength * .75) * (hit ? 1 : .5)
      const count = Math.ceil((hit ? 6 : 3) + tier.decoration * 12 * intensity * (reduced ? .38 : 1))
      launchChips(base, at, count, radius * (base === 'earth' ? .66 : base === 'water' ? .51 : .35),
        intensity * (base === 'wind' ? 3.14 : base === 'water' ? 3.3 : 2.55), base === 'earth' || base === 'water' ? 1.1 : .42, life, random)
      if (hit && base === 'water') {
        launchChips(base, at, reduced ? 3 : 8, radius * .57, 3.25 * intensity, 1.9, life, random)
      }
      if (hit && tier.smoke && (base === 'earth' || base === 'fire')) {
        launchChips('smoke', at, Math.ceil(count * .42), radius * .42, 1.2 * intensity, .62, life, random)
      }
      if (hit && (base === 'water' || base === 'wind' || power.wave > 0)) {
        const reach = .47 + radius * 2.6 + power.wave * 1.45
        wave(base, at, reach * (reduced ? .63 : 1), life * .83, base !== 'fire' && base !== 'neutral')
        if (!reduced && (base === 'water' || base === 'wind')) wave(base, at, reach * 1.25, life * .58, false)
      }
      if (hit && tier.light && power.light > 0) {
        const brightness = Math.min(5.6, power.light * 4.4 * (reduced ? .5 : 1))
        // One point light and one recoil envelope prevent additive bursts from volleys.
        if (brightness >= lit.intensity) {
          lit.position.copy(at)
          lit.color.set(palette[base].light)
          lit.distance = power.reach
          lit.intensity = brightness
          lit.visible = true
        }
      }
      if (hit && !reduced) impulse = Math.max(impulse, power.recoil / (1 + viewer.distanceTo(at) * .15))
    },
    step(dt: number) {
      lit.intensity *= Math.exp(-dt * 12.5)
      impulse *= Math.exp(-dt * 14)
      if (lit.intensity < .004) { lit.intensity = 0; lit.visible = false }
      if (impulse < .001) impulse = 0
      for (let i = waves.length - 1; i >= 0; i--) {
        const item = waves[i]
        item.age += dt
        const t = Math.min(1, item.age / item.end)
        item.mesh.material.opacity = .70 * (1 - t) ** 1.55
        item.mesh.scale.setScalar(item.radius * (.22 + .78 * (1 - (1 - t) ** 2)))
        if (t >= 1) {
          waves.splice(i, 1)
          item.mesh.removeFromParent()
          wavePool.push(item)
        }
      }
      for (const kind of batchKinds) {
        const { mesh, live, available } = batches[kind]
        for (let i = live.length - 1; i >= 0; i--) {
          const item = live[i]
          item.time += dt
          if (item.time >= item.life) {
            available.push(item)
            live[i] = live[live.length - 1]
            live.pop()
            continue
          }
          const t = item.time / item.life
          const weight = kind === 'earth' || kind === 'water' ? -6.2 : kind === 'smoke' ? 1.05 : -.48
          item.speed.y += weight * dt
          item.at.addScaledVector(item.speed, dt)
          if (item.at.y < .08) {
            item.at.y = .08
            item.speed.y = Math.abs(item.speed.y) * .23
          }
          const size = item.scale * (kind === 'smoke' ? (.55 + Math.sin(t * Math.PI)) * (1 - t) : (1 - t) ** .65)
          cursor.position.copy(item.at)
          cursor.scale.set(size, kind === 'water' ? size * 1.7 : size, kind === 'wind' ? size * 3 : size)
          cursor.rotation.set(item.time * item.twirl, item.time * 8, item.time * 5)
          cursor.updateMatrix()
          mesh.setMatrixAt(i, cursor.matrix)
        }
        const changed = Boolean(mesh.count || live.length)
        mesh.count = live.length
        mesh.visible = live.length > 0
        if (changed) mesh.instanceMatrix.needsUpdate = true
      }
    },
    clear() {
      for (const item of waves.splice(0)) { item.mesh.removeFromParent(); wavePool.push(item) }
      for (const { mesh, live, available } of batchList) {
        available.push(...live)
        live.length = 0
        mesh.count = 0
        mesh.visible = false
      }
      impulse = lit.intensity = 0
      lit.visible = false
    },
  }
}
