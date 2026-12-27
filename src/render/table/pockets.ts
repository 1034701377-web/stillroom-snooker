import { POCKETS } from '../../game/table.ts'
import type { Point } from '../../game/types.ts'
import { mix, offset, radial, TAU } from './stock.ts'
import type { Profile, Stock } from './stock.ts'
import type { RailEnd } from './rails.ts'

type Pocket = typeof POCKETS[number]

function sweep(p: Point, a: Point, b: Point) {
  const start = Math.atan2(a.z - p.z, a.x - p.x)
  const finish = Math.atan2(b.z - p.z, b.x - p.x)
  const angle = (finish - start + TAU) % TAU
  return (t: number) => radial(start + t * angle)
}

export function pocket(stock: Stock, a: RailEnd, b: RailEnd) {
  const distance = (p: Point) => Math.hypot(a.jaw.x - p.x, a.jaw.z - p.z)
  const p = POCKETS.reduce((best, q) => distance(best) < distance(q) ? best : q)
  const middle = p.x === 0
  const count = middle ? 28 : 40
  const opening = sweep(p, a.jaw, b.jaw)
  const iron = sweep(p, a.edge, b.edge)
  const rows = Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count
    const n = iron(t)
    const da = n.x * a.normal.x + n.z * a.normal.z, db = n.x * b.normal.x + n.z * b.normal.z
    // The outer casting is tangent to both straight rails. The smaller
    // inner contour meets the exact endpoints of the two rubber facings.
    const r = middle ? .097 / da + .002 * Math.sin(Math.PI * t)
      : .113 / (Math.min(da, db) >= 0 ? 1 : Math.max(da, db))
    const edge = offset(p, n, r)
    const jaw = offset(p, opening(t), distance(p) + (.05 - distance(p)) * Math.sin(Math.PI * t))
    const end = t < .5 ? a : b
    const ease = Math.min(1, Math.min(t, 1 - t) * 5)
    const crown = mix(end.crown, mix(jaw, edge, .29), ease)
    const seat = mix(end.seat, mix(jaw, edge, .45), ease)
    const normal = middle || Math.min(da, db) < 0 ? (da > db ? a.normal : b.normal) : n
    const roll = (s: number) => offset(edge, normal, (s - 1) * .040)
    const lip = (s: number) => mix(jaw, crown, s)
    const skin: Array<[Point, number, number]> = [
      [lip(.08), -.04, .055], [jaw, .008, .08], [jaw, .026, .20],
      [jaw, .033, .45], [lip(.04), .037, .72], [lip(.13), .0415, .92],
      [lip(.34), .0448, 1.04], [crown, .0465, 1], [seat, .047, .97],
      [roll(.54), .0468, 1.02], [roll(.67), .0464, .95], [roll(.69), .046, .65],
      [roll(.76), .046, .68], [roll(.78), .0463, .98], [roll(.86), .0459, 1],
      [roll(.94), .044, 1], [roll(.985), .041, .94], [edge, .037, .83],
      [edge, .017, .69], [roll(.986), .014, .53]
    ]
    return { skin, roll, jaw, edge, u: t * (middle ? 2.1 : 3.6) }
  })
  stock.leather.grid(count, rows[0].skin.length - 1, (i, j) => {
    const { skin, u } = rows[i]
    const [q, y, l] = skin[j]
    return [q.x, y, q.z, u, j * .07, l]
  })
  // Fold both cut ends of the hide down over the facing and timber joint.
  for (const end of [0, count]) {
    const fold = rows[end].skin.slice(3, 18)
    stock.leather.grid(fold.length - 1, 1, (i, j) => {
      const [q, y] = fold[end === 0 ? i : fold.length - i - 1]
      return [q.x, j ? -.039 : y, q.z, i / 12, j, j ? .21 : .61]
    })
  }
  for (let k = 0; k < count; k++) {
    stock.maple.grid(1, 1, (i, j) => {
      const t = j ? .745 : .71
      const q = mix(rows[k].roll(t), rows[k + 1].roll(t), i ? .78 : .14)
      return [q.x, .04614, q.z, i, j, .76]
    })
  }
  const lip: Profile = [
    [.966, .0155, .41], [.986, .014, .64], [1, .012, 1], [1, .009, .93],
    [.994, .008, .63], [.994, -.027, .86], [1, -.029, 1.1], [1, -.033, 1],
    [.98, -.036, .71], [.88, -.043, .51], [.53, -.053, .41], [.11, -.059, .26]
  ]
  stock.brass.grid(count, lip.length - 1, (i, j) => {
    const { jaw, edge, u } = rows[i]
    const [s, y, l] = lip[j]
    const q = mix(jaw, edge, s)
    return [q.x, y, q.z, u, y * 30, l]
  })
  net(stock, p)
}

// Opposite helical strands meet on each course. Drift the bottom outward a
// little so the softly gathered cotton bag hangs clear of the frame.
function net(stock: Stock, p: Pocket) {
  const strands = 11, courses = 10
  const bottom = { x: Math.sign(p.x) * .022, z: Math.sign(p.z) * .025 }
  const point = (k: number, hand: number, row: number) => {
    const t = row / courses
    const n = radial((2 * k + row * hand) * Math.PI / strands)
    const r = p.r - .006 - .008 * Math.sin(t * Math.PI * 1.75) - (p.r - .008) * t ** 6
    const q = offset(offset(p, bottom, t), n, r)
    return { ...q, y: -.055 - .208 * t + .003 * Math.sin(k * 2 + row) * t, n }
  }
  for (let k = 0; k < strands; k++) {
    for (const hand of [-1, 1]) {
      const sections = Array.from({ length: courses + 1 }, (_, row) => {
        const { x, z, y, n } = point(k, hand, row)
        const before = point(k, hand, Math.max(0, row - 1)), after = point(k, hand, Math.min(courses, row + 1))
        const dy = after.y - before.y
        const by = n.z * (after.x - before.x) - n.x * (after.z - before.z)
        const size = .00185 / Math.hypot(dy, by)
        return { x, z, y, n, bx: -n.z * dy * size, by: by * size, bz: n.x * dy * size }
      })
      stock.cord.grid(courses, 4, (i, j) => {
        const { x, y, z, n, bx, by, bz } = sections[i]
        const s = Math.sin(j * Math.PI / 2), d = Math.cos(j * Math.PI / 2) * .00185
        const light = .24 + .62 * Math.min(i / 3, 1) - .22 * (i / courses) ** 4
        return [x + n.x * d + bx * s, y + by * s, z + n.z * d + bz * s, i, j, light]
      })
    }
  }
  const cuff: Profile = [
    [p.r - .009, -.058, .19], [p.r - .005, -.056, .32],
    [p.r - .002, -.058, .63], [p.r - .003, -.064, .59], [p.r - .008, -.067, .48]
  ]
  stock.cord.grid(28, cuff.length - 1, (i, j) => {
    const [r, y, l] = cuff[j], q = offset(p, radial(TAU * i / 28), r)
    return [q.x, y, q.z, i, j, l]
  })
}
