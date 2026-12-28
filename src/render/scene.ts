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

// Work in target-relative polar coordinates. A change of ends travels round
// the white instead of crossing straight through the table or flipping at zenith.
function cameraRig(camera: THREE.PerspectiveCamera) {
  const focus = new THREE.Vector3(), goal = new THREE.Vector3()
  let yaw = 0, pitch = 0, distance = 0, ox = 0, oy = 0, previous = 0
  return (pose: Pose, w: number, h: number, now: number) => {
    const { cue, direction: d, zoom, mode, follow } = pose
    const aspect = w / h, tall = aspect < .92
    let az = Math.atan2(-d.z, -d.x), tilt = pose.tilt
    let length: number, fov: number, x = 0, y = 0
    if (mode === 'home') {
      const px = tall ? -3.75 : -3.35, pz = tall ? .97 : 2.15
      const rise = tall ? 1.6 : 1.22
      goal.set(0, tall ? .07 : .1, 0)
      az = Math.atan2(pz, px)
      tilt = Math.atan2(rise, Math.hypot(px, pz))
      length = Math.hypot(px, rise, pz)
      fov = tall ? clamp(64 / (aspect * 1.57), 49, 86) : clamp(42 * (1.68 / aspect) ** .68, 31, 61)
      x = tall ? -.132 : -.151 - .04 * clamp((1.58 - aspect) * 4, 0, 1)
      y = tall ? -.132 : -.064
    } else if (mode === 'top') {
      az = tall ? Math.PI : Math.PI / 2
      tilt = Math.PI / 2 - .0001
      const margin = h <= 540 ? 64 : tall ? 128 : 82
      const usable = Math.max(.52, 1 - 2 * margin / h)
      const a = HALF_LENGTH + .14, b = HALF_WIDTH + .14
      fov = 15
      length = Math.max((tall ? a : b) / usable, (tall ? b : a) / (aspect - 20 / h)) /
        (Math.tan(fov * radians / 2) * zoom)
      const bias = clamp((zoom - 1) * .8, 0, .85)
      goal.set(cue.x * bias, R, cue.z * bias)
      y = tall ? .031 : 0
    } else if (follow) {
      az += pose.azimuth
      tilt = clamp(pose.tilt + .14, .35, 1.4)
      length = 3.75 / zoom
      goal.set(follow.x * .32, R, follow.z * .32)
      fov = tall ? 73 : 51
    } else if (mode === 'cue') {
      const eye = .83 / zoom, ahead = .43 / zoom
      const rise = Math.tan(tilt) * eye
      const anchor = pose.anchor ?? cue
      goal.set(anchor.x + d.x * ahead, R, anchor.z + d.z * ahead)
      az += pose.peek ?? 0
      tilt = Math.atan2(rise, eye + ahead)
      length = Math.hypot(eye + ahead, rise)
      fov = clamp(42 + 8 * tilt + 18 * Math.max(0, 1 - aspect), 40, 61)
      y = -.052
    } else {
      az += pose.azimuth
      const anchor = pose.anchor ?? cue
      // A standing turn tracks the line. Walking farther round the table
      // brings the centre of the bed into view, even at a cushion.
      const orbit = clamp(Math.abs(pose.azimuth) / 1.45, 0, 1)
      const ahead = .73 / zoom
      goal.set((anchor.x + d.x * ahead) * (1 - orbit), R, (anchor.z + d.z * ahead) * (1 - orbit))
      length = (1.91 + .82 * orbit) / zoom
      fov = tall ? 69 : 53
      y = h <= 540 ? .10 : tall ? .067 : .038
    }
    const delta = Math.atan2(Math.sin(az - yaw), Math.cos(az - yaw))
    const error = Math.abs(delta) + Math.abs(tilt - pitch) + Math.abs(length - distance) / length +
      goal.distanceTo(focus) + Math.abs(camera.fov - fov) / 45 + Math.abs(x - ox) + Math.abs(y - oy)
    const moving = distance > 0 && error > .00012
    const dt = previous ? Math.max(1, now - previous) : 16
    const k = moving ? 1 - Math.exp(-dt / 35) : 1
    previous = moving ? now : 0
    focus.lerp(goal, k)
    yaw += delta * k
    pitch += (tilt - pitch) * k
    distance += (length - distance) * k
    ox += (x - ox) * k
    oy += (y - oy) * k
    camera.fov += (fov - camera.fov) * k
    const depth = Math.cos(pitch) * distance
    camera.position.set(focus.x + Math.cos(yaw) * depth, focus.y + distance * Math.sin(pitch),
      focus.z + Math.sin(yaw) * depth)
    camera.lookAt(focus)
    camera.near = clamp(camera.position.y * .075, .012, .8)
    camera.setViewOffset(w, h, ox * w, oy * h, w, h)
    if (camera.position.y < glassHeight - .018) camera.layers.enable(1)
    else camera.layers.disable(1)
    camera.updateMatrixWorld()
    return moving
  }
}

export function createScene(canvas: HTMLCanvasElement, context: WebGL2RenderingContext): View {
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.11
  const camera = new THREE.PerspectiveCamera(42, 1, .012, 52)
  const setCamera = cameraRig(camera)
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
    draw(picture, now) {
      const moving = setCamera(picture.pose, w, h, now)
      table.setEye(camera.position)
      const { mode, zoom, tilt } = picture.pose
      frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      for (const { mesh, bounds } of walls) mesh.visible = frustum.intersectsBox(bounds)
      equipment.updateBalls(picture, mode === 'cue' || zoom > 1.35 || (mode === 'table' && tilt < .58))
      equipment.updateCue(picture.pose.cue, picture.shot, picture.pullback, picture.showPower3D,
        mode === 'cue' ? .83 / zoom : undefined)
      guides.draw(picture, Math.max(w, h))
      renderer.render(scene, camera)
      return moving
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
