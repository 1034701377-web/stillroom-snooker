import * as THREE from 'three'
import type { Picture } from './view.ts'
import { createCue } from './equipment/cue.ts'
import { ballMaterial } from './equipment/phenolic.ts'
import { ballShadows } from './equipment/shadows.ts'

const pigments = [
  [.82, .722, .544], [.291, .0018, .004], [.595, .295, .002], [.002, .088, .023],
  [.164, .048, .013], [.009, .083, .321], [.525, .088, .142], [.0017, .0018, .0024]
].map(([r, g, b]) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace))
const capacity = 22

export function createEquipment() {
  const group = new THREE.Group()
  const centres = Array.from({ length: capacity }, () => new THREE.Vector4())
  const colours = Array.from({ length: capacity }, () => pigments[0])
  const count = { value: 0 }, dots = { value: false }
  // A reduced mesh still keeps the silhouette well within one screen pixel
  // at table distance. Both views use the same lacquer and neighbours.
  const close = new THREE.SphereGeometry(1, 64, 40)
  const distant = new THREE.SphereGeometry(1, 24, 16)
  const spheres = new THREE.InstancedMesh(close, ballMaterial(centres, colours, count, dots), capacity)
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
  function updateBalls({ balls, rotations, cueDots }: Picture, closeUp: boolean) {
    spheres.geometry = closeUp ? close : distant
    dots.value = !!cueDots && balls[0].active
    let i = 0
    for (const { i: id, active, x, y, z, r, n } of balls) {
      if (!active) continue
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
