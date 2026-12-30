import {
  Color, Fog, GridHelper, PerspectiveCamera, Scene, WebGLRenderer,
} from 'three'

export function createArena(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, antialias: true })
  const scene = new Scene()
  scene.background = new Color('#25233a')
  scene.fog = new Fog('#25233a', 4, 19)
  scene.add(new GridHelper(36, 36, '#89718e', '#544761'))

  const camera = new PerspectiveCamera(58, 1, 0.1, 45)
  camera.position.set(0, 1.65, 6)
  camera.lookAt(0, 0.55, -5)

  return (width: number, height: number, pixelRatio: number) => {
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
}
