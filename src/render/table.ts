import { Group, MeshLambertMaterial, MeshStandardMaterial } from 'three'
import { bed, clothColor } from './table/bed.ts'
import { frame } from './table/frame.ts'
import { pocket } from './table/pockets.ts'
import { rails } from './table/rails.ts'
import { brushed, hide, stock, walnut, wool } from './table/stock.ts'

export function createTable(): Group {
  const group = new Group()
  group.name = 'Tournament table'
  const parts = stock()
  const nap = wool()
  bed(group, parts, nap)
  const ends = rails(parts)
  ends.forEach(({ to }, i) => pocket(parts, to, ends[(i + 1) % ends.length].from))
  frame(group, parts)

  parts.cloth.add(group, 'Cushions', new MeshLambertMaterial({
    map: nap, color: clothColor, vertexColors: true
  }))
  parts.lining.add(group, 'Pocket wells', new MeshLambertMaterial({
    color: 0x20160f, vertexColors: true
  }))
  parts.walnut.add(group, 'French polish', new MeshStandardMaterial({
    map: walnut(), roughness: .38, metalness: .035, vertexColors: true,
    // Keep steep, subpixel faces on the leg blocks behind the cloth under MSAA.
    polygonOffset: true, polygonOffsetFactor: .65
  }))
  parts.maple.add(group, 'Stringing and saddle stitch', new MeshStandardMaterial({
    color: 0xd6ab70, roughness: .49, vertexColors: true
  }))
  parts.brass.add(group, 'Brushed brass', new MeshStandardMaterial({
    map: brushed(), color: 0xcf9e61, metalness: .77, roughness: .265, vertexColors: true
  }))
  parts.leather.add(group, 'Pocket leathers', new MeshStandardMaterial({
    map: hide(), color: 0xa87544, roughness: .69, vertexColors: true
  }))
  parts.cord.add(group, 'Woven cotton', new MeshLambertMaterial({
    color: 0xd9c8a6, vertexColors: true
  }))
  return group
}
