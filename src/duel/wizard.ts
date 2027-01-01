import * as T from 'three'
import type { CpuView } from './cpu.ts'
import type { HitSphere, Point3 } from './collision.ts'

const body: HitSphere[] = [
  { x: 0, y: .43, z: 0, radius: .32 },
  { x: 0, y: .83, z: 0, radius: .36 },
  { x: 0, y: 1.19, z: 0, radius: .37 },
  { x: 0, y: 1.55, z: 0, radius: .33 },
  { x: 0, y: 1.90, z: 0, radius: .28 },
  { x: -.39, y: 1.22, z: .07, radius: .21 },
  { x: .39, y: 1.26, z: .10, radius: .21 },
]
const defeatSeconds = .78

export function createWizard(scene: T.Scene, z = -5.0) {
  const root = new T.Group()
  root.position.z = z
  root.visible = false
  scene.add(root)
  const pivot = new T.Group()
  root.add(pivot)
  const torso = new T.Group()
  pivot.add(torso)
  torso.position.y = 1
  const cloth = new T.MeshStandardMaterial({ color: '#34466d', roughness: .9, flatShading: true })
  const dark = new T.MeshStandardMaterial({ color: '#262438', roughness: .86, flatShading: true })
  const leather = new T.MeshStandardMaterial({ color: '#685143', roughness: .91, flatShading: true })
  const bronze = new T.MeshStandardMaterial({ color: '#d9ab60', roughness: .65, flatShading: true })
  const face = new T.MeshStandardMaterial({ color: '#cd9d80', roughness: .95, flatShading: true })
  const crystal = new T.MeshStandardMaterial({ color: '#a8e5c3', emissive: '#63c9a8', emissiveIntensity: .56, flatShading: true })
  const box = new T.BoxGeometry(1, 1, 1)
  const ball = new T.SphereGeometry(1, 9, 6)
  const gem = new T.OctahedronGeometry(1)
  const taper = new T.CylinderGeometry(.72, 1, 1, 8)
  const rod = new T.CylinderGeometry(1, 1, 1, 6)

  function mesh(parent: T.Group, geometry: T.BufferGeometry, material: T.Material,
    x: number, y: number, z: number, sx: number, sy: number, sz: number) {
    const item = new T.Mesh(geometry, material)
    item.position.set(x, y, z)
    item.scale.set(sx, sy, sz)
    parent.add(item)
    return item
  }

  const legs = [-.15, .15].map(x => {
    const leg = new T.Group()
    leg.position.set(x, .63, 0)
    pivot.add(leg)
    mesh(leg, box, leather, 0, -.54, .09, .22, .18, .37)
    mesh(leg, taper, dark, 0, -.24, 0, .13, .56, .14)
    return leg
  })
  mesh(torso, taper, cloth, 0, -.39, 0, .39, .88, .28)
  mesh(torso, taper, cloth, 0, .23, 0, .33, .62, .27).rotation.z = Math.PI
  mesh(torso, rod, leather, 0, .015, 0, .295, .085, .205)
  mesh(torso, box, bronze, 0, .014, .224, .115, .081, .038)
  mesh(torso, box, bronze, 0, .245, .256, .055, .34, .023)
  mesh(torso, gem, bronze, 0, .452, .258, .092, .07, .041)

  const head = new T.Group()
  head.position.set(0, .84, 0)
  torso.add(head)
  mesh(head, ball, cloth, 0, .015, -.034, .285, .303, .266)
  mesh(head, ball, dark, 0, -.025, .159, .213, .222, .105)
  mesh(head, ball, face, 0, -.037, .202, .159, .173, .078)
  mesh(head, gem, face, 0, -.06, .277, .037, .051, .048)
  for (const x of [-.061, .061]) mesh(head, box, dark, x, -.024, .272, .034, .015, .014)

  const arms = [-1, 1].map(side => {
    const arm = new T.Group()
    arm.position.set(side * .275, .42, .018)
    arm.rotation.z = side * .28
    arm.rotation.x = side === 1 ? -.22 : -.08
    torso.add(arm)
    mesh(arm, taper, cloth, 0, -.23, 0, .15, .50, .15)
    mesh(arm, rod, bronze, 0, -.49, .018, .117, .039, .115)
    mesh(arm, ball, face, 0, -.55, .028, .082, .10, .085)
    return arm
  })
  const staff = new T.Group()
  arms[1].add(staff)
  staff.position.set(.022, -.55, .091)
  staff.rotation.set(.19, 0, -.34)
  mesh(staff, rod, leather, 0, .065, 0, .036, 1.56, .036)
  mesh(staff, rod, bronze, 0, .80, 0, .062, .125, .062)
  const crystalTip = mesh(staff, gem, crystal, 0, .955, 0, .123, .179, .123)

  const aim = new T.Vector3()
  const light = new T.Mesh(gem, new T.MeshBasicMaterial({
    color: '#b9f7d9', transparent: true, opacity: .61, blending: T.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  }))
  light.visible = false
  crystalTip.add(light)
  let fall = 0
  function casting(view: CpuView | undefined, reduced: boolean) {
    const arm = arms[1]
    const phase = view?.phase
    const progress = view?.progress ?? 0
    const raise = phase === 'prepare' ? progress
      : phase === 'draw' || phase === 'analyze' || phase === 'charge' ? 1
        : phase === 'release' || phase === 'failed' ? 1 - progress : 0
    const swing = phase === 'release' && !reduced ? Math.sin(progress * Math.PI) : 0
    arm.rotation.x = -.22 - .92 * raise - .55 * swing
    arm.rotation.z = .28 + .38 * raise + .35 * swing
    arm.rotation.y = phase === 'draw' && !reduced ? .15 * Math.sin(progress * Math.PI * 6) : 0
    const charge = phase === 'charge' ? 1 + progress : raise * .72
    crystal.emissiveIntensity = .56 + charge * 1.42
    light.visible = raise > 0 && phase !== 'failed'
    light.scale.setScalar(1.04 + .48 * charge)
  }
  return {
    root,
    aim() { return aim.set(root.position.x, root.position.y + 1.18, root.position.z) },
    hitSpheres(yaw = root.rotation.y, at: Point3 = root.position) {
      const sin = Math.sin(yaw), cos = Math.cos(yaw)
      return body.map(sphere => ({ x: at.x + sphere.x * cos + sphere.z * sin, y: at.y + sphere.y,
        z: at.z - sphere.x * sin + sphere.z * cos, radius: sphere.radius }))
    },
    reset() {
      fall = 0
      pivot.rotation.set(0, 0, 0)
      pivot.position.set(0, 0, 0)
      torso.rotation.set(0, 0, 0)
      torso.position.y = 1
      for (const leg of legs) leg.rotation.set(0, 0, 0)
      casting(undefined, false)
    },
    casting,
    update(time: number, dt: number, hit: number, defeated: boolean, reduced: boolean, stride: number, gait: number, roll: number) {
      if (defeated) {
        fall = reduced ? 1 : Math.min(1, fall + dt / defeatSeconds)
        const ease = fall * fall * (3 - 2 * fall)
        pivot.rotation.z = -ease * 1.52
        pivot.position.set(-ease * .24, ease * .28, 0)
      } else {
        torso.position.y = 1 + (reduced ? 0 : Math.sin(time * 2.3) * .018)
        torso.rotation.z = reduced ? 0 : Math.sin(time * 1.07) * .025
        const step = reduced ? 0 : Math.sin(stride * 5.8) * gait
        legs[0].rotation.z = step * .30
        legs[1].rotation.z = -step * .30
        pivot.position.y = reduced ? 0 : Math.abs(step) * .06 - Math.abs(roll) * .27
        pivot.rotation.z = reduced ? 0 : step * .05 - roll * .55
        pivot.rotation.x = -hit * .16
        pivot.position.z = -hit * .11
      }
      return defeated && fall < 1
    },
  }
}
