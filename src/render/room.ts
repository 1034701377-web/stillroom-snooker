import * as THREE from 'three'
import { interior } from './room/interior.ts'
import { height, lampY, glassHeight, paintCeiling, paintFloor, type Wall } from './room/paint.ts'

const plans: Wall[] = [
  { name: 'bar', half: 4.2, lamp: 2.04 },
  { name: 'window', half: 5.2, lamp: 2.76 },
  { name: 'end', half: 4.2, lamp: 1.94 },
  { name: 'bench', half: 5.2, lamp: 2.76 },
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
  const lamp = new THREE.Group()
  lamp.name = 'Suspended opal table light'
  lamp.position.y = .84 + glassHeight
  const black = new THREE.MeshStandardMaterial({ color: 0x202022, roughness: .69, metalness: .38 })
  const shell = new THREE.BoxGeometry(3.32, .167, 1.265)
  const p = shell.attributes.position
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * .88, p.getY(i), p.getZ(i) * .65)
  }
  shell.computeVertexNormals()
  lamp.add(new THREE.Mesh(shell.translate(0, .084, 0), black))
  for (const s of [-1, 1]) {
    lamp.add(new THREE.Mesh(new THREE.BoxGeometry(3.32, .052, .102).translate(0, -.022, s * .581), black))
    lamp.add(new THREE.Mesh(new THREE.BoxGeometry(.09, .052, 1.06).translate(s * 1.615, -.022, 0), black))
    const reach = height - .84 - glassHeight - .16
    for (const t of [-1, 1]) {
      const cable = new THREE.CylinderGeometry(.006, .006, reach, 8)
      lamp.add(new THREE.Mesh(cable.translate(s * 1.19, .16 + reach / 2, t * .32), black))
    }
  }
  // Recess the opal panels behind a black perimeter and cross-baffles.
  for (const x of [-.79, 0, .79]) {
    lamp.add(new THREE.Mesh(new THREE.BoxGeometry(.023, .038, 1.06).translate(x, -.019, 0), black))
  }
  const glass = new THREE.PlaneGeometry(3.14, 1.06).rotateX(Math.PI / 2)
  lamp.add(new THREE.Mesh(glass, new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.42, 2.20, 1.87)
  })))
  lamp.traverse(part => part.layers.set(1))
  return lamp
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
  card(emitter(.012, .16, .043), 3.57, 1.78, -.19).rotation.x = -Math.PI / 2
  card(emitter(1.8, 1.73, 1.59), 3.14, 1.06, glassHeight).rotation.x = Math.PI / 2
  card(emitter(12.3, 11.87, 10.95), 3.14, .67, glassHeight - .001).rotation.x = Math.PI / 2
  const amber = emitter(1.55, .68, .22)
  plans.forEach((wall, i) => {
    for (const s of [-1, 1]) {
      const light = card(amber, .216, .30, lampY - .84)
      light.rotation.y = (i - 1) * Math.PI / 2
      light.translateZ(wall.half === 4.2 ? -4.99 : -3.99)
      light.translateX(s * wall.lamp)
    }
  })
  const pmrem = new THREE.PMREMGenerator(renderer)
  const result = pmrem.fromScene(envScene, .03, .05, 20, { size: 128 })
  pmrem.dispose()
  panel.dispose()
  surfaces.forEach(m => m.dispose())
  return result.texture
}
