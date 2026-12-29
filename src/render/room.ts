import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { HALF_LENGTH, HALF_WIDTH } from '../game/table.ts'
import { interior } from './room/interior.ts'
import { height, lampY, glassHeight, paintCeiling, paintFloor, type Wall } from './room/paint.ts'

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
  const lamp = new THREE.Group()
  lamp.name = 'Suspended opal table light'
  lamp.position.y = .84 + glassHeight
  const casing: THREE.BufferGeometry[] = []
  const trim: THREE.BufferGeometry[] = []
  const black = new THREE.MeshStandardMaterial({ color: 0x342d2b, emissive: 0x171312,
    roughness: .57, metalness: .48, envMapIntensity: .75 })
  // The light is recessed. Its spill grazes just the inside of each
  // louvre, leaving a satin edge visible from a player's eye level.
  black.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 lampPoint;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nlampPoint = position;')
    shader.fragmentShader = 'varying vec3 lampPoint;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      vec3 face = inverseTransformDirection(normal, viewMatrix);
      float edge = (1. - smoothstep(.37, .39, abs(lampPoint.z))) *
                   (1. - smoothstep(1.42, 1.44, abs(lampPoint.x)));
      float spill = edge * (1. - smoothstep(.0, .066, abs(lampPoint.y + .026)));
      totalEmissiveRadiance += vec3(.18,.14,.103) * spill *
          (1. - abs(face.y)) * smoothstep(.022, .032, -lampPoint.y);
    `)
  }
  const lip = new THREE.MeshStandardMaterial({ color: 0x8b6845, emissive: 0x402b17, metalness: .75,
    roughness: .41, envMapIntensity: .65 })
  const shell = new THREE.BoxGeometry(3.12, .136, .97)
  const p = shell.attributes.position
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * .92, p.getY(i), p.getZ(i) * .61)
  }
  shell.computeVertexNormals()
  casing.push(shell.translate(0, .068, 0).toNonIndexed())
  trim.push(new RoundedBoxGeometry(3.126, .008, .976, 1, .002).translate(0, -.002, 0))
  casing.push(new THREE.BoxGeometry(3.12, .020, .97).translate(0, -.016, 0).toNonIndexed())
  for (const s of [-1, 1]) {
    casing.push(new RoundedBoxGeometry(3.12, .062, .103, 2, .007).translate(0, -.046, s * .433))
    casing.push(new RoundedBoxGeometry(.14, .062, .77, 2, .007).translate(s * 1.49, -.046, 0))
    const reach = height - .84 - glassHeight - .13
    for (const t of [-1, 1]) {
      const cable = new THREE.CylinderGeometry(.007, .007, reach, 8)
      casing.push(cable.translate(s * 1.12, .13 + reach / 2, t * .22).toNonIndexed())
      trim.push(new THREE.CylinderGeometry(.013, .019, .046, 12).translate(s * 1.12, .155, t * .22).toNonIndexed())
    }
  }
  // A recessed, low-glare diffuser. The fins shade the ends at playing
  // height while leaving the full luminous rectangle visible in the balls.
  for (const s of [-1, 1]) for (let i = 0; i < 5; ++i) {
    casing.push(new RoundedBoxGeometry(.012, .052, .764, 1, .002).translate((.80 + .126*i) * s, -.052, 0))
  }
  // The fixture is rigid. Submit each finish only once as we walk around it.
  lamp.add(new THREE.Mesh(mergeGeometries(casing), black))
  lamp.add(new THREE.Mesh(mergeGeometries(trim), lip))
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
  card(emitter(.012, .16, .043), 2 * HALF_LENGTH, 2 * HALF_WIDTH, -.19).rotation.x = -Math.PI / 2
  card(emitter(1.8, 1.73, 1.59), 2.85, .77, glassHeight).rotation.x = Math.PI / 2
  card(emitter(12.3, 11.87, 10.95), 2.85, .55, glassHeight - .001).rotation.x = Math.PI / 2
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
