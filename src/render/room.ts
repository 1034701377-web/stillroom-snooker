import * as THREE from 'three'
import { interior } from './room/interior.ts'
import { height, paintCeiling, paintFloor, type Wall } from './room/paint.ts'

const plans: Wall[] = [
  { name: 'gallery', half: 4.2, lamp: 1.94, pictures: [[0, 2.07, 2.31, 1.094], [3.094, 2.04, .769, 1.018]] },
  { name: 'window', half: 5.2, lamp: 2.76, pictures: [[-3.9, 2.056, .746, 1.018], [3.9, 2.056, .746, 1.018]] },
  { name: 'entry', half: 4.2, lamp: 1.78, pictures: [[-3.042, 2.04, .789, 1.086], [3.042, 2.04, .789, 1.086]] },
  { name: 'salon', half: 5.2, lamp: 2.76, pictures: [[-1.04, 2.056, .76, .985], [0, 2.056, .76, .985], [1.04, 2.056, .76, .985]] },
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

/** The softbox shares its height and spacing with the reflection shader. */
function diffuser() {
  const positions: number[] = [], colours: number[] = []
  function face(a: number[], b: number[], c: number[], d: number[], tint: number) {
    const colour = new THREE.Color(tint)
    for (const p of [a, b, c, c, d, a]) {
      positions.push(p[0], .84 + p[1], p[2])
      colours.push(colour.r, colour.g, colour.b)
    }
  }
  function panel(x: number, z: number, w: number, d: number, y: number, tint: number) {
    const { r, g, b } = new THREE.Color(tint)
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [1, 1], [-1, 1], [-1, -1]]) {
      positions.push(x + w * i / 2, .84 + y, z + d * j / 2)
      colours.push(r, g, b)
    }
  }
  // Nested steps in the underside, then the four oxidised-brass edges.
  panel(0, 0, 3.31, 1.39, 1.496, 0x2b251e)
  panel(0, 0, 3.31, 1.39, 1.631, 0x252723)
  panel(0, 0, 3.27, 1.35, 1.494, 0xb39562)
  panel(0, 0, 3.24, 1.32, 1.492, 0x3b3934)
  for (const x of [-1.068, 0, 1.068]) {
    panel(x, 0, 1.035, 1.27, 1.490, 0xcac4ae)
    for (const sign of [-1, 1]) {
      panel(x, sign * .3, 1.008, .45, 1.488, 0xeee9dc)
      panel(x, sign * .3, .985, .22, 1.486, 0xfff9e8)
    }
  }
  for (const side of [-1, 1]) {
    let y = 1.496
    for (const [h, long, end] of [
      [.014, 0x69513a, 0x55402b], [.008, 0xd6b372, 0xb8965c],
      [.092, 0x292b27, 0x1b211e], [.009, 0x645640, 0x514435],
      [.012, 0x151a18, 0x101310]
    ]) {
      const x = side * 1.655, z = side * .695
      face([x, y, -.695], [x, y, .695], [x, y + h, .695], [x, y + h, -.695], end)
      face([-1.655, y, z], [1.655, y, z], [1.655, y + h, z], [-1.655, y + h, z], long)
      y += h
    }
    for (const z of [-.51, .51]) {
      const x = side * 1.22
      for (const [width, y1, y2, shade] of [[.009, y, 2.65, 0x665640], [.019, y, y + .048, 0x95754c]]) {
        face([x - width, y1, z], [x + width, y1, z], [x + width, y2, z], [x - width, y2, z], shade)
        face([x, y1, z - width], [x, y1, z + width], [x, y2, z + width], [x, y2, z - width], shade)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3))
  const lamp = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }))
  lamp.layers.set(1)
  lamp.name = 'Opal table light'
  return lamp
}
