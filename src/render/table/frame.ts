import { CanvasTexture, MeshBasicMaterial } from 'three'
import type { Group } from 'three'
import { HALF_LENGTH as A, HALF_WIDTH as B, POCKETS } from '../../game/table.ts'
import { radial, Surface } from './stock.ts'
import type { Profile, Stock } from './stock.ts'

// Continuous rounded mouldings. Distances along the perimeter maintain the
// grain scale on the short pieces and around the radiused corners.
function framePart(surface: Surface, x: number, z: number, sx: number, sz: number, bevel: number, profile: Profile) {
  const points: { px: number, pz: number, n: ReturnType<typeof radial>, length: number }[] = []
  let length = (x + z) * .31
  for (let i = 0; i <= 20; i++) {
    const corner = Math.floor(i / 5) % 4
    const n = radial((corner + (i % 5) / 4) * Math.PI / 2)
    const px = x + (corner === 0 || corner === 3 ? 1 : -1) * (sx - bevel) + bevel * n.x
    const pz = z + (corner < 2 ? 1 : -1) * (sz - bevel) + bevel * n.z
    if (i) length += Math.hypot(px - points[i - 1].px, pz - points[i - 1].pz)
    points.push({ px, pz, n, length })
  }
  surface.grid(20, profile.length - 1, (i, j) => {
    const { px, pz, n, length } = points[i]
    const [d, y, light] = profile[j]
    return [px + n.x * d, y, pz + n.z * d, length / 1.68, (d - y) / .36, light]
  })
}

const apron: Profile = [
  [0, -.048, .19], [.018, -.061, .39], [.018, -.081, .61], [.008, -.09, .42],
  [.008, -.196, .55], [.005, -.205, .58], [-.004, -.214, .41], [-.012, -.218, .34], [-.024, -.225, .23]
]
const leg: Profile = [
  [.012, -.063, .24], [.012, -.215, .51], [.009, -.229, .49], [0, -.234, .3],
  [0, -.251, .44], [-.026, -.789, .46], [-.029, -.807, .36],
  [-.034, -.811, .31], [-.034, -.84, .12]
]
const foot: Profile = [[-.027, -.79, .32], [-.026, -.796, .54], [-.028, -.805, .49], [-.03, -.809, .29]]

function contactMap() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const c = canvas.getContext('2d')!
  const shade = c.createRadialGradient(64, 64, 0, 64, 64, 64)
  shade.addColorStop(0, 'rgba(0,0,0,.93)')
  shade.addColorStop(.19, 'rgba(0,0,0,.89)')
  shade.addColorStop(.25, 'rgba(0,0,0,.57)')
  shade.addColorStop(.45, 'rgba(0,0,0,.22)')
  shade.addColorStop(.75, 'rgba(0,0,0,.05)')
  shade.addColorStop(1, 'rgba(0,0,0,0)')
  c.fillStyle = shade
  c.fillRect(0, 0, 128, 128)
  return new CanvasTexture(canvas)
}

export function frameApron(wood: Surface) {
  // Keep the frame behind the wells. Centre the corner mouldings on
  // the pockets so their inner faces cannot cut through the net.
  const overhang = Math.max(...POCKETS.map(p => Math.abs(p.z) - B + p.r))
  const corner = POCKETS[0]
  const bevel = A + overhang - Math.abs(corner.x)
  framePart(wood, 0, 0, A + overhang, B + overhang, bevel, apron)
  wood.grid(1, 1, (i, j) => [
    (2 * i - 1) * (A + .048), -.225, (2 * j - 1) * (B + .048), i, j, .32
  ])
}

export function frame(group: Group, stock: Stock) {
  const contact = new Surface()
  frameApron(stock.walnut)
  const aboveLegs = { walnut: stock.walnut.indexCount, brass: stock.brass.indexCount }
  for (const x of [-1.59, -.53, .53, 1.59]) {
    for (const z of [-.698, .698]) {
      framePart(stock.walnut, x, z, .117, .117, .04, leg)
      framePart(stock.brass, x, z, .117, .117, .04, foot)
      contact.grid(1, 1, (i, j) => [x + i - .5, -.8387, z + .5 - j, i, j, 1])
    }
  }
  contact.add(group, 'Feet · contact', new MeshBasicMaterial({
    map: contactMap(), transparent: true, depthWrite: false, toneMapped: false
  }))
  return aboveLegs
}
