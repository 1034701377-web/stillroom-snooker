import * as THREE from 'three'
import type { Picture } from './view.ts'
import { createCue } from './equipment/cue.ts'
import { ballMaterial } from './equipment/phenolic.ts'
import { ballShadows } from './equipment/shadows.ts'

const pigments = [
  [.94, .824, .602], [.317, .0042, .008], [.632, .326, .0048], [.013, .111, .051],
  [.198, .065, .018], [.022, .158, .833], [.816, .209, .275], [.00145, .0015, .0019]
].map(([r, g, b]) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace))
const capacity = 22

export function createEquipment(multisample: boolean) {
  const group = new THREE.Group()
  const centres = Array.from({ length: capacity }, () => new THREE.Vector4())
  const colours = Array.from({ length: capacity }, () => pigments[0])
  const count = { value: 0 }, dots = { value: false }
  const spheres = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2),
    ballMaterial(centres, colours, count, dots, multisample), capacity)
  const shadows = ballShadows(spheres)
  const { cue, shadow, updateCue } = createCue()
  spheres.name = 'Phenolic balls'
  spheres.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  spheres.frustumCulled = shadows.frustumCulled = false
  spheres.count = shadows.count = 0
  group.add(shadows, spheres, shadow, cue)

  const matrix = new THREE.Matrix4()
  const orientation = new THREE.Quaternion()
  const position = new THREE.Vector3(), scale = new THREE.Vector3()
  function updateBalls({ balls, rotations, cueDots, placement }: Picture) {
    dots.value = !!cueDots && balls[0].active && !placement
    let i = 0
    for (const { i: id, active, x, y, z, r, n } of balls) {
      // Removing it here also removes its shadow and all reflected copies.
      if (!active || (placement && id === 0)) continue
      centres[i].set(x, y, z, r)
      colours[i] = pigments[n]
      if (rotations && rotations.length >= 4 * (id + 1)) orientation.fromArray(rotations, id * 4).normalize()
      else orientation.identity()
      spheres.setMatrixAt(i++, matrix.compose(position.set(x, y, z), orientation, scale.setScalar(r)))
    }
    count.value = shadows.count = spheres.count = i
    spheres.instanceMatrix.needsUpdate = true
  }

  return { group, updateBalls, updateCue }
}
