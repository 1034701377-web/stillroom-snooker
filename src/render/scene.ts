import * as THREE from 'three'
import { clamp, guide } from '../game/aim.ts'
import { initialDirection } from '../physics/contact.ts'
import { HALF_LENGTH, HALF_WIDTH, RADIUS as R } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import type { Picture, Pose, View } from './view.ts'
import { createEquipment } from './equipment.ts'
import { createTable } from './table.ts'
import { createRoom, environment } from './room.ts'
import { glassHeight } from './room/paint.ts'

const radians = Math.PI / 180
// The sight is a single transparent draw. Preallocate three rings and three
// strokes, then update the coloured quads only when the aim changes.
function sight() {
  const sides = 48
  const circle = Array.from({ length: sides + 1 }, (_, i) => {
    const t = 2 * Math.PI * i / sides
    return [Math.cos(t), Math.sin(t)]
  })
  const capacity = sides * 3 + 3
  const pos = new THREE.BufferAttribute(new Float32Array(capacity * 12), 3).setUsage(THREE.DynamicDrawUsage)
  const rgba = new THREE.BufferAttribute(new Float32Array(capacity * 16), 4).setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', pos)
  geometry.setAttribute('color', rgba)
  geometry.setIndex(Array.from({ length: capacity }, (_, i) => {
    const j = 4 * i
    return [j, j + 1, j + 2, j, j + 2, j + 3]
  }).flat())
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    vertexShader: `
      varying vec4 ink;
      varying float across;
      void main() {
        int corner = gl_VertexID % 4;
        across = (corner == 0 || corner == 3) ? -1.0 : 1.0;
        ink = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec4 ink;
      varying float across;
      void main() {
        float aa = max(.08, .5 * fwidth(across));
        float coverage = clamp((.48 - abs(across)) / (2. * aa) + .5, 0., min(1., .48 / aa));
        gl_FragColor = vec4(ink.rgb, ink.a * coverage);
        #include <colorspace_fragment>
      }`
  }))
  mesh.name = 'Aiming guide'
  mesh.renderOrder = 4
  mesh.frustumCulled = false
  const neutral = new THREE.Color(0xfffbe8), brass = new THREE.Color(0xffd68b)
  let cursor = 0
  function vertex(x: number, y: number, z: number, ink: THREE.Color, opacity: number) {
    pos.setXYZ(cursor, x, y, z)
    rgba.setXYZW(cursor++, ink.r, ink.g, ink.b, opacity)
  }
  function ring(p: Point, y: number, r: number, ink: THREE.Color) {
    const inner = r - .0034, outer = r + .0034
    for (let i = 0; i < sides; i++) {
      const a = circle[i], b = circle[i + 1]
      vertex(p.x + a[0] * outer, y, p.z + a[1] * outer, ink, .68)
      vertex(p.x + a[0] * inner, y, p.z + a[1] * inner, ink, .68)
      vertex(p.x + b[0] * inner, y, p.z + b[1] * inner, ink, .68)
      vertex(p.x + b[0] * outer, y, p.z + b[1] * outer, ink, .68)
    }
  }
  function line(a: Point, b: Point, width: number, ink: THREE.Color, opacity: number) {
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz)
    if (length < .002) return
    const x = -dz * width / (2 * length), z = dx * width / (2 * length)
    vertex(a.x - x, R, a.z - z, ink, opacity)
    vertex(a.x + x, R, a.z + z, ink, opacity)
    vertex(b.x + x, R, b.z + z, ink, opacity)
    vertex(b.x - x, R, b.z - z, ink, opacity)
  }
  function draw({ balls, movingCue, guides, shot, pose, selected }: Picture, width: number) {
    cursor = 0
    if (selected !== null && balls[selected]?.active) ring(balls[selected], .001, R * 1.47, brass)
    if (movingCue) ring(balls[0], .001, R * 1.7, neutral)
    if (shot && guides && balls[0].active) {
      const thick = pose.mode === 'cue' ? .00245 : clamp(8 / width, .0032, .012)
      const { end, object, target, tangent } = guide(balls, initialDirection(shot))
      line(balls[0], end, thick, neutral, .49)
      if (object) {
        ring(end, R, R, neutral)
        line(object, target, thick * 1.18, brass, .72)
        line(end, tangent, thick, neutral, .46)
      }
    }
    mesh.visible = cursor > 0
    if (mesh.visible) {
      geometry.setDrawRange(0, cursor * 1.5)
      pos.needsUpdate = rgba.needsUpdate = true
    }
  }
  return { group: mesh, draw }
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
      camera.position.set(-3.75, 1.67, .97)
      camera.lookAt(0, .07, 0)
      camera.fov = clamp(64 / (aspect * 1.57), 49, 86)
      camera.setViewOffset(w, h, -.132 * w, -.132 * h, w, h)
    } else {
      camera.position.set(-3.35, 1.32, 2.15)
      camera.lookAt(0, .1, 0)
      camera.fov = clamp(42 * Math.pow(1.68 / aspect, .68), 31, 61)
      const offset = .151 + .04 * clamp((1.58 - aspect) * 4, 0, 1)
      camera.setViewOffset(w, h, -offset * w, -.064 * h, w, h)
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
  // Cut away the overhead fitting as soon as the camera rises above its glass.
  if (camera.position.y < glassHeight - .018) camera.layers.enable(1)
  else camera.layers.disable(1)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}

export function createScene(canvas: HTMLCanvasElement, context: WebGL2RenderingContext): View {
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.11
  const camera = new THREE.PerspectiveCamera(42, 1, .012, 52)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0f1211)
  const room = createRoom(), table = createTable()
  scene.environment = environment(renderer, room)
  scene.environmentIntensity = .34
  // Two broad overlapping pools at the quarter points of the diffuser.
  scene.add(new THREE.HemisphereLight(0xfff7ea, 0x8b6954, .52))
  for (const x of [-.88, .88]) {
    const key = new THREE.PointLight(0xfff8eb, 2.55, 4.6, 2)
    key.position.set(x, glassHeight, 0)
    scene.add(key)
  }
  const equipment = createEquipment(), guides = sight()
  // The opaque bed hides most of the floor. Draw the interior after the
  // equipment and bed so covered fragments fail the depth test early.
  room.renderOrder = 3
  scene.add(room, table.group, equipment.group, guides.group)
  for (const set of [room, table.group]) {
    set.updateMatrixWorld(true)
    set.traverse(part => {
      part.matrixAutoUpdate = false
      part.matrixWorldAutoUpdate = false
    })
  }
  const frustum = new THREE.Frustum(), vp = new THREE.Matrix4()
  const walls = room.children.slice(1).map(mesh => ({ mesh, bounds: new THREE.Box3().setFromObject(mesh) }))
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
      table.setEye(camera.position)
      const { mode, zoom, tilt } = picture.pose
      frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      for (const { mesh, bounds } of walls) mesh.visible = frustum.intersectsBox(bounds)
      equipment.updateBalls(picture, mode === 'cue' || zoom > 1.35 || (mode === 'table' && tilt < .58))
      equipment.updateCue(picture.pose.cue, picture.shot, picture.pullback, picture.showPower3D,
        mode === 'cue' ? .74 / zoom : undefined)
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
