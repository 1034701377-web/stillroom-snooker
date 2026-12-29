import { HALF_WIDTH, POCKETS } from '../../game/table.ts'
import type { Point } from '../../game/types.ts'
import { mix, offset, radial, TAU } from './stock.ts'
import type { Profile, Stock } from './stock.ts'
import type { RailEnd } from './rails.ts'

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
  const back = HALF_WIDTH + .134 - Math.abs(p.z)
  const count = middle ? 28 : 40
  const opening = sweep(p, a.jaw, b.jaw)
  const iron = sweep(p, a.edge, b.edge)
  const rows = Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count
    const n = iron(t)
    const da = n.x * a.normal.x + n.z * a.normal.z, db = n.x * b.normal.x + n.z * b.normal.z
    // The outer casting is tangent to both straight rails. The smaller
    // inner contour meets the exact endpoints of the two rubber facings.
    const r = middle ? back / da + .002 * Math.sin(Math.PI * t)
      : back / (Math.min(da, db) >= 0 ? 1 : Math.max(da, db))
    const edge = offset(p, n, r)
    const jaw = offset(p, opening(t), distance(p) + (p.r - distance(p)) * Math.sin(Math.PI * t))
    const end = t < .5 ? a : b
    const ease = Math.min(1, Math.min(t, 1 - t) * 5)
    const crown = mix(end.crown, mix(jaw, edge, .29), ease)
    const seat = mix(end.seat, mix(jaw, edge, .45), ease)
    const normal = middle || Math.min(da, db) < 0 ? (da > db ? a.normal : b.normal) : n
    const roll = (s: number) => offset(edge, normal, (s - 1) * .040)
    const lip = (s: number) => mix(jaw, crown, s)
    const skin: Array<[Point, number, number]> = [
      [lip(.08), -.04, .055], [jaw, .008, .08], [jaw, .026, .20],
      [jaw, .032, .42], [lip(.04), .036, .68], [lip(.13), .04, .87],
      [lip(.34), .043, .98], [crown, .0443, 1], [seat, .0446, .97],
      [roll(.57), .0446, 1], [roll(.76), .0445, 1], [roll(.86), .0441, .96],
      [roll(.94), .0425, .91], [roll(.985), .039, .86], [edge, .034, .8],
      [edge, .023, .75], [roll(.986), .02, .53]
    ]
    return { skin, jaw, edge, u: t * (middle ? 2.1 : 3.6) }
  })
  stock.leather.grid(count, rows[0].skin.length - 1, (i, j) => {
    const { skin, u } = rows[i]
    const [q, y, l] = skin[j]
    // Use a separate repeat of the hide for the stitched top. The two
    // end folds and the lower casting should have no visible saddle seam.
    return [q.x, y, q.z, u, 2 + j * .07, l]
  })
  // Fold both cut ends of the hide down over the facing and timber joint.
  for (const end of [0, count]) {
    const fold = rows[end].skin.slice(3, 16)
    stock.leather.grid(fold.length - 1, 1, (i, j) => {
      const [q, y] = fold[end === 0 ? i : fold.length - i - 1]
      return [q.x, j ? -.039 : y, q.z, i / 12, j, j ? .21 : .61]
    })
  }
  const lip: Profile = [
    [.966, .022, .41], [.986, .014, .64], [1, .012, 1], [1, .009, .93],
    [.994, .008, .63], [.994, -.027, .86], [1, -.029, 1.1], [1, -.033, 1],
    [.98, -.036, .71], [.88, -.043, .51], [.53, -.053, .41], [.11, -.059, .26]
  ]
  stock.leather.grid(count, lip.length - 1, (i, j) => {
    const { jaw, edge, u } = rows[i]
    const [s, y, l] = lip[j]
    const q = mix(jaw, edge, s)
    return [q.x, y, q.z, u, y * 30, l]
  })
}
