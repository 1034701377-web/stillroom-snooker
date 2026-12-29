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
  const black = new THREE.MeshStandardMaterial({ color: 0x141315, roughness: .89, metalness: 1, envMapIntensity: .16 })
  const lip = new THREE.MeshStandardMaterial({ color: 0x906538, metalness: .87, roughness: .36, envMapIntensity: .18 })
  const shell = new THREE.BoxGeometry(3.12, .136, .97)
  const p = shell.attributes.position
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * .92, p.getY(i), p.getZ(i) * .61)
  }
  shell.computeVertexNormals()
  lamp.add(new THREE.Mesh(shell.translate(0, .068, 0), black))
  lamp.add(new THREE.Mesh(new THREE.BoxGeometry(3.126, .008, .976).translate(0, -.002, 0), lip))
  lamp.add(new THREE.Mesh(new THREE.BoxGeometry(3.12, .020, .97).translate(0, -.016, 0), black))
  for (const s of [-1, 1]) {
    lamp.add(new THREE.Mesh(new THREE.BoxGeometry(3.12, .062, .103).translate(0, -.046, s * .433), black))
    lamp.add(new THREE.Mesh(new THREE.BoxGeometry(.14, .062, .77).translate(s * 1.49, -.046, 0), black))
    const reach = height - .84 - glassHeight - .13
    for (const t of [-1, 1]) {
      const cable = new THREE.CylinderGeometry(.007, .007, reach, 8)
      lamp.add(new THREE.Mesh(cable.translate(s * 1.12, .13 + reach / 2, t * .22), black))
    }
  }
  // A recessed, low-glare diffuser. The fins shade the ends at playing
  // height while leaving the full luminous rectangle visible in the balls.
  for (const s of [-1, 1]) for (let i = 0; i < 5; ++i) {
    lamp.add(new THREE.Mesh(new THREE.BoxGeometry(.014, .063, .77).translate((.79 + .126*i) * s, -.058, 0), black))
  }
  const glass = new THREE.PlaneGeometry(2.84, .77).rotateX(Math.PI / 2).translate(0, -.027, 0)
  const opal = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.19, 1.09, .93) })
  opal.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 toEye;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\ntoEye = cameraPosition - (modelMatrix * vec4(position, 1.)).xyz;')
    shader.fragmentShader = 'varying vec3 toEye;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
      float angle = abs(normalize(toEye).y);
      outgoingLight *= .055 + 1.79 * smoothstep(.048, .33, angle);
      #include <opaque_fragment>
    `)
  }
  lamp.add(new THREE.Mesh(glass, opal))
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
  card(emitter(1.8, 1.73, 1.59), 2.85, .77, glassHeight).rotation.x = Math.PI / 2
  card(emitter(12.3, 11.87, 10.95), 2.85, .55, glassHeight - .001).rotation.x = Math.PI / 2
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
