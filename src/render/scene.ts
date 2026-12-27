import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { clamp, guide } from '../game/aim.ts'
import { initialDirection } from '../physics/contact.ts'
import { HALF_LENGTH, HALF_WIDTH, RADIUS as R } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import type { Picture, Pose, View } from './view.ts'
import { createEquipment } from './equipment.ts'
import { createTable } from './table.ts'
import { createRoom } from './room.ts'

const radians = Math.PI / 180
const neutral = 0xfffbe8
const brass = 0xffd68b

function sight() {
  const group = new THREE.Group()
  const strip = new THREE.PlaneGeometry().rotateX(-Math.PI / 2)
  function ink(shape: THREE.BufferGeometry, color: number, opacity: number) {
    const mesh = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide
    }))
    mesh.renderOrder = 4
    group.add(mesh)
    return mesh
  }
  const main = ink(strip, neutral, .54)
  const path = ink(strip, brass, .86)
  const cut = ink(strip, neutral, .46)
  const ring = (r: number, color: number) => ink(
    new THREE.RingGeometry(r - .0021, r + .0021, 64).rotateX(-Math.PI / 2), color, .83)
  const ghost = ring(R, neutral), halo = ring(R * 1.47, brass)
  const band = ring(R * 1.7, neutral)
  const line = (mesh: typeof main, a: Point, b: Point, width: number) => {
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    if (length < .002) return
    mesh.visible = true
    mesh.position.set((b.x + a.x) / 2, R, (b.z + a.z) / 2)
    mesh.scale.set(length, 1, width)
    mesh.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x)
  }
  return {
    group,
    draw({ balls, movingCue, guides, shot, pose, selected }: Picture, width: number) {
      for (const item of group.children) item.visible = false
      if (selected !== null && balls[selected]?.active) {
        halo.visible = true
        halo.position.set(balls[selected].x, .001, balls[selected].z)
      }
      if (movingCue) {
        band.visible = true
        band.position.set(balls[0].x, .001, balls[0].z)
      }
      if (!shot || !guides || !balls[0].active) return
      const eye = pose.mode === 'cue'
      const thick = eye ? .0019 : clamp(4.9 / width, .0028, .008)
      const { end, object, target, tangent } = guide(balls, initialDirection(shot))
      line(main, balls[0], end, thick)
      if (!object) return
      ghost.visible = true
      ghost.position.set(end.x, R, end.z)
      line(path, object, target, thick * 1.28)
      line(cut, end, tangent, thick)
    }
  }
}

/** Project the entire playable rectangle into the free area between both HUD rails. */
function overhead(pose: Pose, camera: THREE.PerspectiveCamera, w: number, h: number) {
  const top = pose.mode === 'top'
  const tall = h > w * 1.07
  const tilt = top ? Math.PI / 2 - .0001 : pose.tilt
  const az = (tall ? -Math.PI / 2 : 0) + (top ? 0 : pose.azimuth)
  const sin = Math.sin(az), cos = Math.cos(az)
  const rise = Math.sin(tilt), depth = Math.cos(tilt)
  const compact = h <= 540
  const above = compact ? 50 : 77
  const below = compact ? 62 : tall ? 125 : 94
  const usable = Math.max(h * .52, h - above - below)
  const frac = usable / h
  const fov = top ? 12 : 31 + 26 * depth ** 2
  const slope = Math.tan(fov * radians / 2)
  let length = 0
  for (const x of [-HALF_LENGTH - .14, HALF_LENGTH + .14]) {
    for (const z of [-HALF_WIDTH - .14, HALF_WIDTH + .14]) {
      const across = x * cos - z * sin
      const along = x * sin + z * cos
      const halfWidth = Math.abs(across) / ((w - (tall ? 16 : 38)) / h)
      const halfHeight = Math.abs(along) * rise / frac
      length = Math.max(length, along * depth + Math.max(halfWidth, halfHeight) / slope)
    }
  }
  // Orbit inside the room. A shallow look can crop the rail, never the room's wall.
  length = Math.min(length / pose.zoom, 5.04 / (Math.abs(sin) * depth), 4.04 / (Math.abs(cos) * depth))
  const focus = clamp((pose.zoom - 1) * 1.3, 0, .9)
  const x = pose.cue.x * focus * .8, z = pose.cue.z * focus * .8
  camera.position.set(x + sin * length * depth, R + length * rise, z + cos * length * depth)
  camera.lookAt(x, R, z)
  camera.fov = fov
  camera.setViewOffset(w, h, 0, (below - above) / 2, w, h)
}

function setCamera(camera: THREE.PerspectiveCamera, pose: Pose, w: number, h: number) {
  const aspect = w / h
  camera.aspect = aspect
  // At a high table view the cloth and contact shadow planes are less than
  // a millimetre apart. Keep depth resolution for them even at the far rail.
  camera.near = pose.mode === 'top' ? .8 : pose.mode === 'table' ? .09 : .012
  if (pose.mode === 'home') {
    const tall = aspect < .92
    if (tall) {
      camera.position.set(-3.95, 1.74, .81)
      camera.lookAt(0, .03, 0)
      camera.fov = clamp(67 / (aspect * 1.46), 54, 91)
      camera.setViewOffset(w, h, 0, -.068 * h, w, h)
    } else {
      camera.position.set(-3.35, 1.32, 2.15)
      camera.lookAt(0, .1, 0)
      camera.fov = clamp(42 * Math.pow(1.68 / aspect, .68), 31, 61)
      camera.setViewOffset(w, h, -.151 * w, -.064 * h, w, h)
    }
  } else if (pose.mode === 'cue') {
    const { cue, direction } = pose
    const eye = .74 / pose.zoom
    const aim = .37 / pose.zoom
    const lift = clamp(pose.tilt, .05, 1.16)
    camera.position.set(cue.x - direction.x * eye, R + Math.tan(lift) * eye, cue.z - direction.z * eye)
    camera.lookAt(cue.x + direction.x * aim, R, cue.z + direction.z * aim)
    camera.fov = clamp(39 + 10 * lift + 17 * Math.max(0, 1 - aspect), 36, 61)
    camera.setViewOffset(w, h, 0, -.047 * h, w, h)
  } else overhead(pose, camera, w, h)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}

export function createScene(canvas: HTMLCanvasElement, context: WebGL2RenderingContext): View {
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping
  const camera = new THREE.PerspectiveCamera(42, 1, .012, 52)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0f1211)
  const dome = new THREE.HemisphereLight(0xedf3ff, 0x8c6445, 1.25)
  const key = new THREE.DirectionalLight(0xfffbef, 1.9)
  key.position.set(-.9, 4, -.72)
  const bounce = new THREE.DirectionalLight(0xffdbb1, .55)
  bounce.position.set(2, 1, 1.3)
  scene.add(dome, key, bounce)

  const studio = new RoomEnvironment()
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(studio, .035, .1, 30, { size: 64 }).texture
  scene.environmentIntensity = .35
  studio.dispose()
  pmrem.dispose()
  const equipment = createEquipment(), guides = sight()
  const room = createRoom()
  scene.add(room, createTable(), equipment.group, guides.group)
  let w = 1, h = 1
  const projected = new THREE.Vector3(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0))
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2()
  return {
    threeD: true,
    resize() {
      w = Math.max(1, canvas.clientWidth)
      h = Math.max(1, canvas.clientHeight)
      const limit = matchMedia('(pointer: coarse)').matches ? 2_000_000 : 4_200_000
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2.25, Math.sqrt(limit / (w * h))))
      renderer.setSize(w, h, false)
    },
    draw(picture) {
      setCamera(camera, picture.pose, w, h)
      equipment.updateBalls(picture.balls)
      equipment.updateCue(picture.pose.cue, picture.shot, picture.pullback)
      guides.draw(picture, Math.max(w, h))
      renderer.render(scene, camera)
    },
    project(p, height = R) {
      projected.set(p.x, height, p.z).project(camera)
      if (projected.z > 1 || projected.z < -1) return { x: Infinity, y: Infinity }
      return { x: w * (1 + projected.x) / 2, y: h * (1 - projected.y) / 2 }
    },
    point(x, y, height = R) {
      pointer.set(x / w * 2 - 1, 1 - y / h * 2)
      ray.setFromCamera(pointer, camera)
      plane.constant = -height
      if (!ray.ray.intersectPlane(plane, projected)) return null
      return { x: projected.x, z: projected.z }
    }
  }
}
