import * as THREE from 'three'
import type { Ball } from '../game/types.ts'
import { createCue } from './equipment/cue.ts'
import { ballMaterial } from './equipment/phenolic.ts'
import { ballShadows } from './equipment/shadows.ts'

const pigments = [
  0xfffbea, 0xdc0512, 0xffca0b, 0x005425,
  0x914015, 0x074dd9, 0xff7396, 0x0c0d14
].map(hex => new THREE.Color(hex))
const capacity = 22

export function createEquipment() {
  const group = new THREE.Group()
  const centres = Array.from({ length: capacity }, () => new THREE.Vector4())
  const colours = Array.from({ length: capacity }, () => pigments[0])
  const count = { value: 0 }
  // A reduced mesh still keeps the silhouette well within one screen pixel
  // at table distance. Both views use the same lacquer and neighbours.
  const close = new THREE.SphereGeometry(1, 48, 32)
  const distant = new THREE.SphereGeometry(1, 24, 16)
  const spheres = new THREE.InstancedMesh(close, ballMaterial(centres, colours, count), capacity)
  const shadows = ballShadows(spheres)
  const { cue, shadow, updateCue } = createCue()
  spheres.name = 'Phenolic balls'
  spheres.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  spheres.frustumCulled = shadows.frustumCulled = false
  spheres.count = shadows.count = 0
  group.add(shadows, spheres, shadow, cue)

  const matrix = new THREE.Matrix4()
  let lastBalls: readonly Ball[] | undefined
  function updateBalls(balls: readonly Ball[], closeUp: boolean, animated: boolean) {
    spheres.geometry = closeUp ? close : distant
    if (lastBalls === balls && !animated) return
    lastBalls = balls
    let i = 0
    for (const { active, x, y, z, r, n } of balls) {
      if (!active) continue
      centres[i].set(x, y, z, r)
      colours[i] = pigments[n]
      spheres.setMatrixAt(i++, matrix.makeScale(r, r, r).setPosition(x, y, z))
    }
    count.value = shadows.count = spheres.count = i
    spheres.instanceMatrix.needsUpdate = true
  }

  return { group, updateBalls, updateCue }
}
