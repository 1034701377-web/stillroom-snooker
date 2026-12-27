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
  return room
}
