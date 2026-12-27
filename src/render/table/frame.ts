import { CanvasTexture, MeshBasicMaterial } from 'three'
import type { Group } from 'three'
import { HALF_LENGTH as A, HALF_WIDTH as B } from '../../game/table.ts'
import { radial, Surface, TAU } from './stock.ts'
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
  [0, -.048, .29], [.019, -.059, .41], [.023, -.07, .61], [.022, -.075, .79],
  [.014, -.081, .86], [.006, -.081, .45], [.006, -.09, .56], [.011, -.093, .87],
  [.011, -.098, .92], [.004, -.102, .76], [0, -.108, .64], [0, -.182, .97],
  [.006, -.189, 1], [.011, -.192, 1.07], [.011, -.198, .77], [.006, -.2, .51],
  [.006, -.207, .68], [.015, -.21, .89], [.018, -.213, 1.08], [.017, -.221, .91],
  [.009, -.227, .83], [-.018, -.227, .58]
]
const block: Profile = [
  [0, -.059, .42], [.007, -.072, .64], [.007, -.087, .71], [.001, -.093, .56],
  [0, -.103, .84], [0, -.202, .96], [.006, -.209, 1], [.007, -.218, 1.05],
  [.005, -.222, .74], [0, -.225, .62], [0, -.25, .79], [-.005, -.256, .89],
  [-.01, -.259, .71]
]

// Eight turned legs, a tight neck above the melon and a low brass ferrule.
const turning: Profile = [
  [.111, -.244, .39], [.119, -.257, .52], [.12, -.266, .71],
  [.117, -.272, .83], [.106, -.277, .57], [.106, -.284, .53],
  [.118, -.287, .96], [.127, -.293, 1.07], [.131, -.302, .98],
  [.13, -.312, .87], [.121, -.321, .77], [.103, -.327, .49],
  [.097, -.336, .66], [.091, -.358, .86], [.092, -.368, .95],
  [.099, -.374, 1.08], [.105, -.376, 1], [.106, -.383, .85],
  [.101, -.389, .68], [.101, -.396, .61], [.113, -.411, .91],
  [.128, -.439, .98], [.134, -.464, 1.07], [.133, -.494, 1],
  [.127, -.521, .96], [.115, -.555, .96], [.092, -.6, .92],
  [.079, -.638, .85], [.075, -.667, .83], [.078, -.679, .95],
  [.092, -.685, 1], [.094, -.692, .87], [.091, -.70, .76], [.087, -.702, .59],
  [.088, -.715, .61], [.105, -.723, .91], [.114, -.735, 1.06],
  [.117, -.748, .97], [.116, -.758, .84], [.107, -.769, .73], [.099, -.773, .59],
  [.1, -.781, .62], [.109, -.787, .96], [.109, -.817, .81],
  [.099, -.822, .58], [.091, -.827, .32], [.091, -.84, .16]
]
const ferrule: Profile = [
  [.109, -.787, .59], [.111, -.789, .83], [.111, -.793, .93],
  [.11, -.795, .68], [.11, -.811, .72], [.111, -.813, .81], [.109, -.817, .53]
]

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

export function frame(group: Group, stock: Stock) {
  const contact = new Surface()
  framePart(stock.walnut, 0, 0, A - .08, B - .08, .052, apron)
  stock.walnut.grid(1, 1, (i, j) => [
    (2 * i - 1) * (A - .09), -.225, (2 * j - 1) * (B - .09), i, j, .32
  ])
  const aboveLegs = { walnut: stock.walnut.indexCount, brass: stock.brass.indexCount }
  for (const x of [-1.59, -.53, .53, 1.59]) {
    for (const z of [-.698, .698]) {
      framePart(stock.walnut, x, z, .126, .126, .016, block)
      stock.walnut.grid(1, 1, (i, j) => [
        x + (2 * i - 1) * .116, -.258, z + (2 * j - 1) * .116, i, j, .39
      ])
      for (const [profile, surface] of [[turning, stock.walnut], [ferrule, stock.brass]] as const) {
        surface.grid(32, profile.length - 1, (i, j) => {
          const a = i * TAU / 32
          const [d, y, light] = profile[j]
          const flute = Math.max(0, 1 - ((y + .51) / .12) ** 2) * (.5 + .5 * Math.sin(a * 8))
          const r = d - .0027 * flute
          return [x + r * Math.cos(a), y, z + r * Math.sin(a), -y / 1.2 + x, i / 16 + z, light - flute * .09]
        })
      }
      contact.grid(1, 1, (i, j) => [x + i - .5, -.8387, z + .5 - j, i, j, 1])
    }
  }
  contact.add(group, 'Feet · contact', new MeshBasicMaterial({
    map: contactMap(), transparent: true, depthWrite: false, toneMapped: false
  }))
  return aboveLegs
}
