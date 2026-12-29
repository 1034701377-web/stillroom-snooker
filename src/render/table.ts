import { Group, MeshLambertMaterial, MeshStandardMaterial, type Vector3 } from 'three'
import { finish } from './table/finish.ts'
import { bed } from './table/bed.ts'
import { frame } from './table/frame.ts'
import { pocket } from './table/pockets.ts'
import { rails } from './table/rails.ts'
import { brushed, hide, stock, walnut, wool } from './table/stock.ts'

export function createTable() {
  const group = new Group()
  group.name = 'Tournament table'
  const parts = stock()
  const nap = wool()
  bed(group, parts, nap)
  const ends = rails(parts)
  ends.forEach(({ to }, i) => pocket(parts, to, ends[(i + 1) % ends.length].from))
  const aboveLegs = frame(group, parts)

  parts.cloth.add(group, 'Cushions', finish('wool', nap.map))
  parts.lining.add(group, 'Pocket wells', new MeshLambertMaterial({
    color: 0x09080a, vertexColors: true
  }))
  const timber = parts.walnut.add(group, 'French polish', finish('walnut', walnut()))
  parts.maple.add(group, 'Stringing', new MeshStandardMaterial({
    color: 0x624e3e, roughness: .56, vertexColors: true
  }))
  const metal = parts.brass.add(group, 'Brushed brass', new MeshStandardMaterial({
    map: brushed(), color: 0xcf9e61, metalness: .77, roughness: .265, vertexColors: true
  }))
  parts.leather.add(group, 'Pocket leathers', finish('leather', hide()))
  // Project the bounds of all eight legs up to the bed. If every
  // projection fits under solid cloth, skip their indices in both batches.
  function setEye(eye: Vector3) {
    const t = .84 / (.84 + eye.y)
    const x = Math.abs(eye.x), z = Math.abs(eye.z)
    const hidden = 1.73 + (x - 1.73) * t < 1.74 && .84 + (z - .84) * t < .98 &&
      .39 - (x + .39) * t > .06
    timber.geometry.setDrawRange(0, hidden ? aboveLegs.walnut : Infinity)
    metal.geometry.setDrawRange(0, hidden ? aboveLegs.brass : Infinity)
  }
  return { group, setEye }
}
