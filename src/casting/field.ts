import * as T from 'three'
import { rangeSettings as s } from './settings.ts'

export function buildField(scene: T.Scene) {
  const rock = new T.MeshStandardMaterial({ color: '#7b8690', roughness: 0.93, flatShading: true })
  const trim = new T.MeshStandardMaterial({ color: '#a69b8b', roughness: 0.8, flatShading: true })
  const metal = new T.MeshStandardMaterial({ color: '#433c4b', roughness: 0.66, metalness: 0.25 })
  const inlay = new T.MeshStandardMaterial({ color: '#bcd9cc', emissive: '#70b5a3', emissiveIntensity: 0.4 })
  const box = new T.BoxGeometry(1, 1, 1)
  const column = new T.CylinderGeometry(1, 1.16, 1, 7)
  function place(parent: T.Object3D, geometry: T.BufferGeometry, material: T.Material,
    x: number, y: number, z: number, sx: number, sy: number, sz: number) {
    const object = new T.Mesh(geometry, material)
    object.position.set(x, y, z)
    object.scale.set(sx, sy, sz)
    parent.add(object)
    return object
  }

  scene.background = new T.Color('#617d96')
  scene.fog = new T.Fog('#617d96', 19, 50)
  scene.add(new T.HemisphereLight('#e9f5ff', '#504557', 1.62))
  const sun = new T.DirectionalLight('#fff2d7', 1.43)
  sun.position.set(-6, 9, 5)
  scene.add(sun)

  const terrain = new T.MeshStandardMaterial({ color: '#647573', roughness: 1 })
  place(scene, box, terrain, 0, -0.25, -11, 60, 0.32, 75)
  const rows = 19, cols = 12
  const tile = new T.InstancedMesh(box, new T.MeshStandardMaterial({ roughness: 0.94, flatShading: true }), rows * cols)
  const transform = new T.Object3D()
  const tones = ['#849195', '#758286', '#929b9b', '#7c898e', '#88969e'].map(color => new T.Color(color))
  for (let z = 0; z < rows; z++) {
    for (let x = 0; x < cols; x++) {
      const index = z * cols + x
      transform.position.set((x - 5.5) * 1.17 + (z % 2 ? 0.29 : 0), -0.065, 7 - z * 1.55)
      transform.scale.set(1.145, 0.13, 1.52)
      transform.updateMatrix()
      tile.setMatrixAt(index, transform.matrix)
      tile.setColorAt(index, tones[(x * 11 + z * 7 + x * z) % tones.length])
    }
  }
  scene.add(tile)

  const crystal = new T.OctahedronGeometry(0.24)
  const halo = new T.TorusGeometry(1, 0.026, 5, 44)
  for (const side of [-1, 1]) {
    place(scene, box, rock, side * 6.55, 0.42, -9, 0.64, 0.84, 29)
    place(scene, box, trim, side * 6.55, 0.86, -9, 0.8, 0.15, 29)
    for (const z of [0, -7, -14, -20]) {
      const x = side * 5.25, h = z === -14 ? 2.15 : 2.65
      place(scene, box, trim, x, 0.16, z, 0.91, 0.32, 0.91)
      place(scene, column, rock, x, h / 2, z, 0.32, h, 0.32)
      place(scene, box, trim, x, h + 0.03, z, 0.76, 0.19, 0.76)
      place(scene, crystal, inlay, x, h + 0.42, z, 0.85, 1.42, 0.85)
    }
  }
  for (const x of [-2.8, 2.8]) place(scene, box, rock, x, 2.1, -19, 0.92, 4.2, 1)
  place(scene, box, trim, 0, 4.18, -19, 6.55, 0.49, 1.2)
  const hills = new T.MeshStandardMaterial({ color: '#526478', roughness: 1, flatShading: true })
  const peak = new T.ConeGeometry(1, 1, 5)
  for (let i = 0; i < 11; i++) {
    const height = 4 + (i * 13 % 8)
    place(scene, peak, hills, (i - 5) * 5.8, height / 2 - 0.3, -31 - (i % 2) * 3, 6.3, height, 4.7)
  }

  const targetStage = new T.Group()
  scene.add(targetStage)
  const { z, y } = s.target
  const dais = new T.CylinderGeometry(1, 1.08, 1, 12)
  place(targetStage, dais, rock, 0, 0.11, z - 0.15, 1.88, 0.22, 1.88)
  place(targetStage, dais, trim, 0, 0.25, z - 0.15, 1.5, 0.13, 1.5)
  const floorRing = place(targetStage, halo, inlay, 0, 0.33, z - 0.15, 1.27, 1.27, 1)
  floorRing.rotation.x = -Math.PI / 2
  for (const x of [-0.61, 0.61]) {
    place(targetStage, box, metal, x, 0.97, z - 0.48, 0.23, 1.4, 0.23)
  }

  const target = new T.Group()
  target.position.set(0, y, z - 0.31)
  targetStage.add(target)
  const disk = new T.CylinderGeometry(1, 1, 1, 32)
  function targetDisk(radius: number, z: number, material: T.Material, thick = 0.028) {
    const board = place(target, disk, material, 0, 0, z, radius, thick, radius)
    board.rotation.x = Math.PI / 2
  }
  const slate = new T.MeshStandardMaterial({ color: '#3d5265', roughness: 0.8 })
  const ivory = new T.MeshStandardMaterial({ color: '#d0b98b', roughness: 0.78 })
  const center = new T.MeshStandardMaterial({ color: '#a15352', emissive: '#ffb984', emissiveIntensity: 0.12 })
  targetDisk(0.94, 0, metal, 0.29)
  targetDisk(0.88, 0.156, ivory)
  targetDisk(0.73, 0.187, slate)
  targetDisk(0.48, 0.217, ivory)
  targetDisk(0.29, 0.245, slate)
  targetDisk(0.16, 0.273, center)
  place(target, halo, inlay, 0, 0, 0.225, 0.74, 0.74, 0.7)
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4
    const tick = place(target, box, inlay, Math.cos(angle) * 0.57, Math.sin(angle) * 0.57, 0.235, 0.06, 0.13, 0.014)
    tick.rotation.z = angle - Math.PI / 2
  }
  // Batch stationary architecture; the target remains an independently animated group.
  const batches = new Map<string, T.Mesh<T.BufferGeometry, T.Material>[]>()
  for (const object of scene.children) {
    if (!(object instanceof T.Mesh) || object instanceof T.InstancedMesh || Array.isArray(object.material)) continue
    const key = object.geometry.uuid + object.material.uuid
    const batch = batches.get(key) ?? []
    batch.push(object)
    batches.set(key, batch)
  }
  for (const batch of batches.values()) {
    if (batch.length < 2) continue
    const instances = new T.InstancedMesh(batch[0].geometry, batch[0].material, batch.length)
    batch.forEach((object, i) => {
      object.updateMatrix()
      instances.setMatrixAt(i, object.matrix)
      object.removeFromParent()
    })
    scene.add(instances)
  }
  const corridor = scene.children.filter(object => object instanceof T.Mesh && object.material !== terrain)
  const court = new T.Group()
  court.visible = false
  scene.add(court)
  const courtTiles = new T.InstancedMesh(box, tile.material, 24 * 24)
  court.add(courtTiles)
  for (let z = 0; z < 24; z++) for (let x = 0; x < 24; x++) {
    const index = z * 24 + x
    transform.position.set((x - 11.5) * 1.25, -.065, -5 + (z - 11.5) * 1.25)
    transform.scale.set(1.23, .13, 1.23)
    transform.updateMatrix()
    courtTiles.setMatrixAt(index, transform.matrix)
    courtTiles.setColorAt(index, tones[(x * 11 + z * 7 + x * z) % tones.length])
  }
  const perimeter = new T.InstancedMesh(column, rock, 16)
  const crowns = new T.InstancedMesh(crystal, inlay, 16)
  court.add(perimeter, crowns)
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8, x = Math.sin(angle) * 16, z = -5 + Math.cos(angle) * 16
    transform.position.set(x, 1.3, z)
    transform.scale.set(.36, 2.6, .36)
    transform.updateMatrix()
    perimeter.setMatrixAt(i, transform.matrix)
    transform.position.y = 2.86
    transform.scale.set(.86, 1.32, .86)
    transform.updateMatrix()
    crowns.setMatrixAt(i, transform.matrix)
  }
  return {
    show(visible: boolean) {
      targetStage.visible = visible
      court.visible = !visible
      for (const object of corridor) object.visible = visible
    },
    react(remaining: number, color: T.Color) {
      center.emissive.copy(color)
      center.emissiveIntensity = 0.12 + remaining * 1.8
      target.rotation.y = Math.sin(remaining * 24) * remaining * 0.085
      target.position.z = z - 0.31 - remaining * 0.11
    },
  }
}
