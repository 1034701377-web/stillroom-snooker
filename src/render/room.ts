import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { HALF_LENGTH, HALF_WIDTH } from '../game/table.ts'
import { interior } from './room/interior.ts'
import { height, lampY, paintCeiling, paintFloor, type Wall } from './room/paint.ts'
import { diffuserY, lamp } from './light.ts'

const plans: (Wall & { radiance: number })[] = [
  { name: 'bar', half: 4.2, lamp: 2.04, radiance: .68 },
  { name: 'window', half: 5.2, lamp: 2.76, radiance: .84 },
  { name: 'end', half: 4.2, lamp: 1.94, radiance: 1.34 },
  { name: 'bench', half: 5.2, lamp: 2.76, radiance: .5 },
]

export function createRoom(): THREE.Group {
  const room = new THREE.Group()
  room.name = 'Stillroom'
  room.position.y = -.84
  // Both planes face into the room, so the ceiling vanishes from overhead views.
  const plane = new THREE.PlaneGeometry(10.4, 8.4)
  for (const upper of [false, true]) {
    const map = new THREE.CanvasTexture(upper ? paintCeiling() : paintFloor())
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 4
    const mesh = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map }))
    mesh.rotation.x = (upper ? 1 : -1) * Math.PI / 2
    mesh.position.y = upper ? height - .075 : 0
    room.add(mesh)
  }
  for (const [i, plan] of plans.entries()) {
    const wall = interior(plan)
    wall.name = plan.name
    wall.rotation.y = (i - 1) * Math.PI / 2
    wall.translateZ(plan.half === 4.2 ? -5.2 : -4.2)
    room.add(wall)
  }
  room.add(diffuser())
  return room
}

function diffuser() {
  const fixture = new THREE.Group()
  fixture.name = 'Suspended opal table light'
  fixture.position.y = .84 + diffuserY
  const casing: THREE.BufferGeometry[] = []
  const trim: THREE.BufferGeometry[] = []
  const { halfLength: x, halfWidth: z, end, side, endDrop, sideDrop } = lamp
  const length = 2 * (x + end), width = 2 * (z + side)
  const top = .116
  // The exterior is a matte hood. A polished finish catches the key
  // meant for the bed and makes the whole side flash during a walk.
  const black = new THREE.MeshLambertMaterial({ color: 0x161413, emissive: 0x0c0b0a })
  const lip = new THREE.MeshStandardMaterial({ color: 0x725337, emissive: 0x24180f, metalness: .68,
    roughness: .44, envMapIntensity: .57 })
  const shell = new THREE.BoxGeometry(length, top, width)
  const p = shell.attributes.position
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * .94, p.getY(i), p.getZ(i) * .8)
  }
  shell.computeVertexNormals()
  casing.push(shell.translate(0, top / 2 + .002, 0).toNonIndexed())
  // The deeper end caps cut glare along the full length of the bed.
  // Shallower side rails leave a sliver of glass visible at the corners.
  trim.push(new RoundedBoxGeometry(length + .003, .005, width + .003, 1, .001).translate(0, .003, 0))
  const reach = height - fixture.position.y - top
  for (const s of [-1, 1]) {
    casing.push(new RoundedBoxGeometry(2 * x, sideDrop, side, 1, .004).translate(0, -sideDrop / 2, s * (z + side / 2)))
    casing.push(new RoundedBoxGeometry(end, endDrop, width, 1, .004).translate(s * (x + end / 2), -endDrop / 2, 0))
    const cable = new THREE.CylinderGeometry(.008, .008, reach, 8)
    casing.push(cable.translate(s * .81, top + reach / 2, 0).toNonIndexed())
    trim.push(new THREE.CylinderGeometry(.013, .019, .037, 12).translate(s * .81, top + .017, 0).toNonIndexed())
    for (let i = 0; i < lamp.fins; ++i) {
      const fin = new THREE.BoxGeometry(lamp.finWidth, lamp.finDepth, 2 * z)
      casing.push(fin.translate(s * (lamp.finStart + lamp.pitch * i), -lamp.finDepth / 2, 0).toNonIndexed())
    }
  }
  const glass = new THREE.PlaneGeometry(2 * x, 2 * z).rotateX(Math.PI / 2)
  const opal = new THREE.MeshBasicMaterial({ color: new THREE.Color(5.2, 4.9, 4.52) })
  fixture.add(new THREE.Mesh(mergeGeometries(casing), black))
  fixture.add(new THREE.Mesh(mergeGeometries(trim), lip))
  fixture.add(new THREE.Mesh(glass, opal))
  fixture.traverse(part => part.layers.set(1))
  return fixture
}

// Capture the same walls and carpet once, before the room joins the live scene.
// The probe is at cloth level. Lower the bounce card to leave a dark horizon.
export function environment(renderer: THREE.WebGLRenderer, room: THREE.Group) {
  const envScene = new THREE.Scene()
  envScene.background = new THREE.Color(0x0c0a09)
  envScene.add(room)
  const panel = new THREE.PlaneGeometry()
  const surfaces: THREE.MeshBasicMaterial[] = []
  function emitter(r: number, g: number, b: number) {
    const surface = new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide })
    surfaces.push(surface)
    return surface
  }
  function card(material: THREE.Material, w: number, h: number, y: number) {
    const mesh = new THREE.Mesh(panel, material)
    mesh.scale.set(w, h, 1)
    mesh.position.y = y
    envScene.add(mesh)
    return mesh
  }
  card(emitter(.012, .16, .043), 2 * HALF_LENGTH, 2 * HALF_WIDTH, -.19).rotation.x = -Math.PI / 2
  card(emitter(1.8, 1.73, 1.59), 2 * lamp.halfLength, 2 * lamp.halfWidth, diffuserY).rotation.x = Math.PI / 2
  card(emitter(12.3, 11.87, 10.95), 2 * lamp.halfLength, 1.45 * lamp.halfWidth, diffuserY - .001).rotation.x = Math.PI / 2
  plans.forEach((wall, i) => {
    // The slats and wood panels change the apparent brightness of the
    // same lamp. Preserve the little twin reflections on the nearest wall.
    const level = wall.radiance
    const amber = emitter(8.5 * level, 4.1 * level, 1.28 * level)
    for (const s of [-1, 1]) for (const end of [-1, 1]) {
      const light = card(amber, .123, .048, lampY - .84 + end * .142)
      light.rotation.y = (i - 1) * Math.PI / 2
      light.translateZ(wall.half === 4.2 ? -4.99 : -3.99)
      light.translateX(s * wall.lamp)
    }
  })
  // The narrow view of the night sky under the blinds. A broad return
  // would light the whole table, while the slit just catches the resin.
  const sky = emitter(2.26, 2.51, 3.07)
  for (let i = -1; i <= 1; i++) {
    const slit = card(sky, 1.125, .044, .958 - .84 + .015)
    slit.position.setX(i * 1.193).setZ(-4.04)
  }
  // A narrow, cool return from the window side of the cue rack. The
  // opposite clip only sees the dark bench. Neither is a pair of lamps.
  for (const z of [-.87, .87]) {
    const edge = z < 0 ? emitter(11.9, 7.24, 2.97) : emitter(1.48, .81, .29)
    const clip = card(edge, .463, .04, 1.84 - .84)
    clip.rotation.y = Math.PI / 2
    clip.position.setX(-4.975).setZ(z)
  }
  const picture = card(emitter(3.65, 2.38, 1.58), .88, .047, 2.405 - .84)
  picture.rotation.y = -Math.PI / 2
  picture.position.x = 5.01
  const pmrem = new THREE.PMREMGenerator(renderer)
  const result = pmrem.fromScene(envScene, .008, .05, 20, { size: 256 })
  pmrem.dispose()
  panel.dispose()
  surfaces.forEach(m => m.dispose())
  return result.texture
}
