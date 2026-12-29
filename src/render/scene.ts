import * as THREE from 'three'
import { clamp, contactOpacity, guide } from '../game/aim.ts'
import { initialDirection } from '../physics/contact.ts'
import { HALF_LENGTH, RADIUS as R } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import type { Picture, View } from './view.ts'
import { createEquipment } from './equipment.ts'
import { keyHeight } from './table/bed.ts'
import { createTable } from './table.ts'
import { createRoom, environment } from './room.ts'
import { cameraRig } from './camera.ts'
import { stillTable } from './still.ts'

// The guide, target rings and placement ticks share one draw.
function sight() {
  const sides = 48
  const circle = Array.from({ length: sides + 1 }, (_, i) => {
    const t = 2 * Math.PI * i / sides
    return [Math.cos(t), Math.sin(t)]
  })
  const capacity = sides * 4 + 24
  const reach = { value: 0 }
  const pos = new THREE.BufferAttribute(new Float32Array(capacity * 12), 3).setUsage(THREE.DynamicDrawUsage)
  const rgba = new THREE.BufferAttribute(new Float32Array(capacity * 16), 4).setUsage(THREE.DynamicDrawUsage)
  const style = new THREE.BufferAttribute(new Uint8Array(capacity * 4), 1).setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('style', style)
  geometry.setAttribute('position', pos)
  geometry.setAttribute('color', rgba)
  geometry.setIndex(Array.from({ length: capacity }, (_, i) => {
    const j = 4 * i
    return [j, j + 1, j + 2, j, j + 2, j + 3]
  }).flat())
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: false, uniforms: { reach },
    vertexShader: `
      attribute float style;
      varying vec4 ink;
      varying float across, along;
      flat varying int kind;
      void main() {
        int corner = gl_VertexID % 4;
        across = (corner == 0 || corner == 3) ? -1.0 : 1.0;
        along = corner < 2 ? 0. : 1.;
        kind = int(style);
        ink = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec4 ink;
      uniform float reach;
      flat varying int kind;
      varying float across, along;
      void main() {
        float aa = max(.008, .5 * fwidth(across));
        float coverage = clamp((.48 - abs(across)) / (2. * aa) + .5, 0., min(1., .48 / aa));
        if (kind == 1) {
          float u = abs(across);
          float fill = .25 * (1. - smoothstep(.73 - aa, .85 + aa, u));
          float sigma = .06 + .56 * aa;
          float edge = exp(-pow(abs(u - .8) / sigma, 2.)) * .06 / sigma;
          float fade = 1. - smoothstep(.23, ${HALF_LENGTH}, along * reach);
          coverage = (fill + .47 * edge) * fade * smoothstep(0., .022, reach * along)
                   * (1. - smoothstep(.86, 1., along));
        } else if (kind == 2) {
          coverage = 1.;
        }
        gl_FragColor = vec4(ink.rgb, ink.a * coverage);
        #include <colorspace_fragment>
      }`
  }))
  mesh.name = 'Aiming guide'
  mesh.renderOrder = 4
  mesh.frustumCulled = false
  const neutral = new THREE.Color(0xfffef7), brass = new THREE.Color(0xffd68b)
  const amber = new THREE.Color(0xffa032)
  let cursor = 0, kind = 0
  function vertex(x: number, y: number, z: number, ink: THREE.Color, opacity: number) {
    style.setX(cursor, kind)
    pos.setXYZ(cursor, x, y, z)
    rgba.setXYZW(cursor++, ink.r, ink.g, ink.b, opacity)
  }
  function ring(p: Point, r: number, ink: THREE.Color, width: number, alpha: number) {
    const inner = r - width, outer = r + width, y = .00065
    for (let i = 0; i < sides; i++) {
      const a = circle[i], b = circle[i + 1]
      vertex(p.x + a[0] * outer, y, p.z + a[1] * outer, ink, alpha)
      vertex(p.x + a[0] * inner, y, p.z + a[1] * inner, ink, alpha)
      vertex(p.x + b[0] * inner, y, p.z + b[1] * inner, ink, alpha)
      vertex(p.x + b[0] * outer, y, p.z + b[1] * outer, ink, alpha)
    }
  }
  function line(a: Point, b: Point, width: number, ink: THREE.Color, opacity: number, endAlpha = opacity) {
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz)
    if (length < .002) return
    const x = -dz * width / (2 * length), z = dx * width / (2 * length)
    const y = .00065
    vertex(a.x - x, y, a.z - z, ink, opacity)
    vertex(a.x + x, y, a.z + z, ink, opacity)
    vertex(b.x + x, y, b.z + z, ink, endAlpha)
    vertex(b.x - x, y, b.z - z, ink, endAlpha)
  }
  const invalid = new THREE.Color(0xff7052)
  function draw({ balls, movingCue, guides, shot, pose, selected, hoverPoint, hoverLegal }: Picture, width: number) {
    cursor = 0
    const thick = pose.mode === 'cue' ? .003 : clamp(8 / width, .004, .012)
    if (selected !== null && balls[selected]?.active) ring(balls[selected], R * 1.47, brass, thick, .73)
    if (hoverPoint) ring(hoverPoint, R * 1.22, hoverLegal === false ? invalid : hoverLegal ? neutral : amber, thick, .88)
    if (movingCue) {
      const cue = balls[0]
      ring(cue, R * 1.7, neutral, thick, .88)
      for (let i = 0; i < sides; i += sides / 4) {
        const [dx, dz] = circle[i]
        const tick = (r: number) => ({ x: cue.x + dx * R * r, z: cue.z + dz * R * r })
        line(tick(1.42), tick(2.1), thick * 2, neutral, .96)
      }
    }
    if (shot && guides && balls[0].active) {
      const direction = initialDirection(shot)
      const { end, object, target } = guide(balls, direction)
      const start = balls[0]
      const distance = Math.hypot(end.x - start.x, end.z - start.z)
      reach.value = Math.min(distance, HALF_LENGTH)
      const stop = { x: start.x + direction.x * reach.value, z: start.z + direction.z * reach.value }
      kind = 1
      // The feather beyond each rail occupies the outer fifth of the quad.
      const inset = Math.min(R, reach.value)
      const from = { x: start.x + direction.x * inset, z: start.z + direction.z * inset }
      line(from, stop, 1.78 * R, neutral, .93)
      kind = 0
      const alpha = contactOpacity(distance)
      if (object && alpha) {
        ring(end, R, neutral, thick * .8, .63 * alpha)
        // Fill the signed cut angle between the launch and contact normals.
        const dx = object.x - end.x, dz = object.z - end.z
        const cut = Math.atan2(direction.x * dz - direction.z * dx, direction.x * dx + direction.z * dz)
        // Across-table cuts foreshorten the stroke to a fraction of a pixel.
        line(object, target, thick * (2.4 + 3 * Math.abs(Math.sin(cut))), amber, .88 * alpha, 0)
        const axis = Math.atan2(direction.z, direction.x) + Math.max(cut, 0)
        const steps = Math.ceil(Math.abs(cut) * 10)
        kind = 2
        for (let i = 0; i < steps; i++) {
          vertex(end.x, .00065, end.z, amber, .46 * alpha)
          for (const j of [i, i + 1]) {
            const a = axis - j * Math.abs(cut) / steps
            vertex(end.x + R * Math.cos(a), .00065, end.z + R * Math.sin(a), amber, .23 * alpha)
          }
          vertex(end.x, .00065, end.z, amber, .46 * alpha)
        }
        kind = 0
      }
    }
    mesh.visible = cursor > 0
    if (mesh.visible) {
      geometry.setDrawRange(0, cursor * 1.5)
      pos.needsUpdate = rgba.needsUpdate = style.needsUpdate = true
    }
  }
  return { group: mesh, draw }
}

export function createScene(canvas: HTMLCanvasElement, context: WebGL2RenderingContext): View {
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.11
  const camera = new THREE.PerspectiveCamera(42, 1, .012, 52)
  const setCamera = cameraRig(camera)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x241b17)
  const room = createRoom(), table = createTable()
  scene.environment = environment(renderer, room)
  scene.environmentIntensity = .34
  scene.add(new THREE.HemisphereLight(0xfff8ec, 0xad886e, .36))
  const key = new THREE.SpotLight(0xfff7e9, 43, 0, Math.PI / 3, .28, 2)
  key.position.set(0, keyHeight, 0)
  scene.add(key, key.target)
  const equipment = createEquipment(!!context.getContextAttributes()?.antialias), guides = sight()
  // The opaque bed hides most of the floor. Draw the interior after the
  // equipment and bed so covered fragments fail the depth test early.
  room.renderOrder = 3
  scene.add(room, table.group, equipment.group, guides.group)
  const drawTable = stillTable(renderer, scene, camera, [room, table.group], [equipment.group, guides.group])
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
      const { mode } = picture.pose
      frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      for (const { mesh, bounds } of walls) mesh.visible = frustum.intersectsBox(bounds)
      equipment.updateBalls(picture)
      equipment.updateCue(picture.pose.cue, picture.shot, picture.pullback, picture.showPower3D,
        mode === 'cue' ? vp : undefined, picture.carry)
      guides.draw(picture, Math.max(w, h))
      drawTable(vp, !!picture.rolling && !moving, now)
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
