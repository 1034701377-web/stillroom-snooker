import * as THREE from 'three'
import { clamp, sightline, type Departure, type GuidePoint } from '../game/aim.ts'
import { RADIUS as R } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import { placementInk, type Picture, type View } from './view.ts'
import { createEquipment } from './equipment.ts'
import { keyHeight } from './table/bed.ts'
import { createTable } from './table.ts'
import { createRoom, environment } from './room.ts'
import { cameraRig } from './camera.ts'
import { stillTable } from './still.ts'
import { FrameBudget } from './resolution.ts'

// The guide, target rings and in-hand marker share one draw.
function sight() {
  const sides = 48
  const circle = Array.from({ length: sides + 1 }, (_, i) => {
    const t = 2 * Math.PI * i / sides
    return [Math.cos(t), Math.sin(t)]
  })
  const capacity = sides * 4 + 168
  const pos = new THREE.BufferAttribute(new Float32Array(capacity * 12), 3).setUsage(THREE.DynamicDrawUsage)
  const rgba = new THREE.BufferAttribute(new Float32Array(capacity * 16), 4).setUsage(THREE.DynamicDrawUsage)
  const style = new THREE.BufferAttribute(new Uint8Array(capacity * 4), 1).setUsage(THREE.DynamicDrawUsage)
  const offset = new THREE.BufferAttribute(new Float32Array(capacity * 4), 1).setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('travel', offset)
  geometry.setAttribute('style', style)
  geometry.setAttribute('position', pos)
  geometry.setAttribute('color', rgba)
  geometry.setIndex(Array.from({ length: capacity }, (_, i) => {
    const j = 4 * i
    return [j, j + 1, j + 2, j, j + 2, j + 3]
  }).flat())
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    vertexShader: `
      attribute float style, travel;
      varying vec4 ink;
      varying float across, along;
      flat varying int kind;
      void main() {
        int corner = gl_VertexID % 4;
        across = (corner == 0 || corner == 3) ? -1.0 : 1.0;
        along = travel;
        kind = int(style);
        ink = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec4 ink;
      flat varying int kind;
      varying float across, along;
      void main() {
        float aa = max(.008, .5 * fwidth(across));
        float coverage = clamp((.48 - abs(across)) / (2. * aa) + .5, 0., min(1., .48 / aa));
        if (kind == 1 || kind == 3) {
          float u = abs(across);
          float body = 1. - smoothstep(.66 - aa, .69 + aa, u);
          float edge = clamp((.105 - abs(u - .78)) / (2. * aa) + .5, 0., min(1., .105 / aa));
          float fade = 1. - smoothstep(.09, 1., along);
          coverage = (.176 * body + .49 * edge) * fade;
          if (kind == 1) coverage *= smoothstep(0., .042, along);
        } else if (kind == 2) {
          coverage = 1. - smoothstep(.025, 1., along);
        }
        gl_FragColor = vec4(ink.rgb, ink.a * coverage);
        #include <colorspace_fragment>
      }`
  }))
  mesh.name = 'Aiming guide'
  mesh.renderOrder = 4
  mesh.frustumCulled = false
  const neutral = new THREE.Color(0xfffef7), brass = new THREE.Color(0xffd68b)
  const amber = new THREE.Color(0xffbb35)
  let cursor = 0, kind = 0
  function vertex(x: number, y: number, z: number, ink: THREE.Color, opacity: number, travel = 0) {
    offset.setX(cursor, travel)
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
  // A constant physical width over the bed gives both parts of the
  // guide the same perspective. Join bends along the first flight.
  const y = .00065
  function band(path: GuidePoint[], alpha: number, leaving = false) {
    const length = path.at(-1)?.at ?? 0
    if (length < .002) return
    kind = leaving ? 3 : 1
    let ux = 0, uz = 0
    for (let i = 0; i < path.length; i++) {
      const p = path[i], prev = path[i - 1] ?? p, next = path[i + 1] ?? p
      const dx = next.x - prev.x, dz = next.z - prev.z
      const scale = R * .676 / Math.max(1e-7, Math.hypot(dx, dz))
      const vx = -dz * scale, vz = dx * scale
      if (i) {
        vertex(prev.x - ux, y, prev.z - uz, neutral, alpha, prev.at / length)
        vertex(prev.x + ux, y, prev.z + uz, neutral, alpha, prev.at / length)
        vertex(p.x + vx, y, p.z + vz, neutral, alpha, p.at / length)
        vertex(p.x - vx, y, p.z - vz, neutral, alpha, p.at / length)
      }
      ux = vx
      uz = vz
    }
    kind = 0
  }

  function spread(object: Point, { sector, radius }: Departure, opacity: number) {
    kind = 2
    function corner(p: GuidePoint, rim: boolean) {
      const k = rim && p.at > R ? R / p.at : 1
      vertex(object.x + k * (p.x - object.x), y, object.z + k * (p.z - object.z),
        amber, p.at < R ? 0 : opacity, k * p.at / radius)
    }
    for (let i = 1; i < sector.length; i++) {
      const a = sector[i - 1], b = sector[i]
      corner(a, true)
      corner(a, false)
      corner(b, false)
      corner(b, true)
    }
    kind = 0
  }
  const legal = new THREE.Color(placementInk.legal), blocked = new THREE.Color(placementInk.blocked)
  const invalid = new THREE.Color(0xff7052)
  function draw({ balls, placement, guides, shot, pose, selected, hoverPoint, hoverLegal }: Picture, width: number) {
    cursor = 0
    const thick = pose.mode === 'cue' ? .003 : clamp(8 / width, .004, .012)
    if (selected !== null && balls[selected]?.active) ring(balls[selected], R * 1.47, brass, thick, .73)
    if (placement?.point) ring(placement.point, R, placement.legal ? legal : blocked, Math.min(thick, .007), .97)
    else if (hoverPoint) ring(hoverPoint, R * 1.22, hoverLegal === false ? invalid : hoverLegal ? neutral : amber, thick, .88)
    if (shot && guides && balls[0].active) {
      const { path, end, object, opacity, after } = sightline(balls, shot)
      band(path, 1)
      if (object && after) {
        spread(object, after, .36 * opacity)
        band(after.leave, opacity, true)
        // Both footprints lie on the cloth and meet at the contact point.
        // Keep them inside the true diameter, even on a glancing cut.
        ring(end, R * .917, neutral, .0049, .52 * opacity)
        ring(object, R * .917, neutral, .0049, .52 * opacity)
      }
    }
    mesh.visible = cursor > 0
    if (mesh.visible) {
      geometry.setDrawRange(0, cursor * 1.5)
      pos.needsUpdate = rgba.needsUpdate = style.needsUpdate = offset.needsUpdate = true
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
  const background = stillTable(renderer, scene, camera, [room, table.group], [equipment.group, guides.group])
  for (const set of [room, table.group]) {
    set.updateMatrixWorld(true)
    set.traverse(part => {
      part.matrixAutoUpdate = false
      part.matrixWorldAutoUpdate = false
    })
  }
  const frustum = new THREE.Frustum(), vp = new THREE.Matrix4()
  const walls = room.children.slice(1).map(mesh => ({ mesh, bounds: new THREE.Box3().setFromObject(mesh) }))
  const info = context.getExtension('WEBGL_debug_renderer_info')
  const swiftShader = !!info && /SwiftShader/i.test(context.getParameter(info.UNMASKED_RENDERER_WEBGL))
  const budget = new FrameBudget(swiftShader)
  let w = 1, h = 1, ratio = 1, wasMoving = false
  const projected = new THREE.Vector3(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0))
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2()
  return {
    threeD: true,
    adaptive: true,
    resize() {
      w = Math.max(1, canvas.clientWidth)
      h = Math.max(1, canvas.clientHeight)
      const limit = matchMedia('(pointer: coarse)').matches ? 2_000_000 : 4_200_000
      ratio = Math.min(devicePixelRatio, 2.25, Math.sqrt(limit / (w * h)))
      renderer.setDrawingBufferSize(w, h, ratio)
    },
    draw(picture, now) {
      const moving = setCamera(picture.pose, w, h, now)
      picture.placement?.reproject?.()
      const next = picture.refresh === 'next' || picture.refresh === 'drag' || (moving && picture.refresh !== 'paused')
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      // A last step may change the matrix even when no more camera frames
      // are due. Invalidate first, then allow a fresh cache on that step.
      const same = background.sameView(vp)
      const settled = picture.pose.turn === 'final' || (wasMoving && !picture.pose.turn)
      wasMoving = moving
      const rolling = !!picture.rolling && !moving && (same || settled)
      const precise = picture.pose.turn === 'fine'
      const cached = rolling && background.ready && budget.limited
      const load = !this.adaptive || !next || precise ? 'still' : cached ? 'cached' : 'moving'
      const scale = budget.scale(now, w * h * ratio ** 2, load)
      if (ratio * scale !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio * scale)
      if (!same) {
        frustum.setFromProjectionMatrix(vp)
        table.setEye(camera.position)
        for (const { mesh, bounds } of walls) mesh.visible = frustum.intersectsBox(bounds)
      }
      const { mode } = picture.pose
      equipment.updateBalls(picture)
      equipment.updateCue(picture.pose.cue, picture.shot, picture.pullback, picture.showPower3D,
        mode === 'cue' ? vp : undefined, picture.carry, picture.carryWithPlayer ? camera.position : undefined)
      guides.draw(picture, Math.max(w, h))
      background.draw(rolling, budget.limited)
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
