import { HALF_LENGTH } from '../../game/table.ts'
import { cushionPaths } from '../../physics/geometry.ts'
import type { Point } from '../../game/types.ts'
import { mix, offset, outside, TAU, unit } from './stock.ts'
import type { Profile, Stock, Surface } from './stock.ts'

export interface RailEnd {
  jaw: Point
  crown: Point
  seat: Point
  edge: Point
  normal: Point
}

// Offsets are measured from the effective line of contact on the rubber.
const cushion: Profile = [
  [.023, -.003, .18], [.018, .002, .29], [.007, .014, .52],
  [.001, .025, .73], [0, .035, .89], [.0006, .037, .96],
  [.002, .039, 1], [.005, .0405, 1.04], [.011, .0411, 1.02],
  [.019, .0414, 1], [.026, .0414, .96]
]
const bead: Profile = [
  [.053, -.014, .25], [.053, .039, .41], [.0535, .042, .59],
  [.055, .0437, .86], [.058, .0445, 1], [.063, .0445, .91]
]
const top: Profile = [
  [.0655, .0445, .86], [.067, .0445, .94],
  [.069, .0448, 1.01], [.081, .0456, 1.04], [.092, .0458, 1.04], [.104, .04545, .96], [.114, .0445, .85]
]
const edge: Profile = [
  [.116, .0445, .87], [.12, .0445, 1], [.124, .0441, 1.04],
  [.128, .0425, 1.11], [.132, .039, 1.03], [.134, .034, 1],
  [.134, .030, .94], [.133, .0285, .71], [.132, .028, .39],
  [.132, .026, .47], [.133, .025, .82], [.134, .023, .95],
  [.134, -.031, 1.02], [.133, -.034, .86], [.129, -.037, .64],
  [.129, -.041, .54], [.133, -.044, .99], [.133, -.049, 1.07],
  [.129, -.054, 1], [.12, -.058, .84], [.114, -.058, .53], [.096, -.058, .32]
]

function bolt(stock: Stock, anchor: Point, t: Point, n: Point) {
  const brass: Profile = [
    [0, .138, .88], [.007, .1376, .89], [.0084, .135, .33],
    [.0095, .136, 1], [.0108, .136, .88], [.0118, .134, .61]
  ]
  stock.brass.grid(16, brass.length - 1, (i, j) => {
    const [r, d, l] = brass[j], a = TAU * i / 16
    const p = offset(offset(anchor, n, d), t, Math.cos(a) * r)
    return [p.x, Math.sin(a) * r - .005, p.z, i / 16, r * 40, l]
  })
}

export function rails(stock: Stock) {
  return cushionPaths.map((path, k) => {
    // Each analytic path comprises one cheek, the straight and the opposing cheek.
    const left = path.length / 2 - 1, right = left + 1
    const t = unit(path[left], path[right])
    const n = outside(t)
    const setback = (point: Point) => Math.abs(point.x) < HALF_LENGTH / 2 ? 0 : .019
    const a = offset(path[left], t, -setback(path[left]))
    const b = offset(path[right], t, setback(path[right]))
    const length = Math.hypot(a.x - b.x, a.z - b.z)
    const start = k * .371

    function trim(surface: Surface, profile: Profile) {
      // Keep long grain parallel to the rail, including around its edge.
      surface.grid(1, profile.length - 1, (i, j) => {
        const [d, y, l] = profile[j]
        const p = offset(i === 0 ? a : b, n, d)
        return [p.x, y, p.z, start + i * length / 1.55, (d - y) / .34 + start, l]
      })
    }
    trim(stock.walnut, bead)
    trim(stock.maple, [[.063, .0445, .41], [.0655, .0445, .44]])
    trim(stock.walnut, top)
    trim(stock.maple, [[.114, .0445, .41], [.116, .0445, .44]])
    trim(stock.walnut, edge)
    for (const f of [.115, .5, .885]) bolt(stock, mix(a, b, f), t, n)

    let s = 0
    const sections = path.map((jaw, i) => {
      const prev = path[Math.max(i - 1, 0)], next = path[Math.min(i + 1, path.length - 1)]
      const normal = outside(unit(prev, next))
      const anchor = i <= left ? mix(a, path[left], i / left) : mix(path[right], b, (i - right) / left)
      const seat = offset(anchor, n, .053)
      const tip = i === 0 || i === path.length - 1
      const crown = tip ? mix(jaw, seat, .46) : offset(jaw, normal, .026)
      s += Math.hypot(jaw.x - prev.x, jaw.z - prev.z)
      return {
        jaw, crown, seat, edge: offset(anchor, n, .134), normal: n, facing: normal, s, tip
      }
    })
    stock.cloth.grid(sections.length - 1, cushion.length, (i, j) => {
      const { jaw, seat, crown, facing, s, tip } = sections[i]
      if (j === cushion.length) return [seat.x, .041, seat.z, s / .27, .50, .74]
      const [d, y, l] = cushion[j]
      const p = tip ? mix(jaw, crown, d / .026) : offset(jaw, facing, d)
      return [p.x, y, p.z, s / .27, (y + d) / .20, l]
    })
    return { from: sections[0], to: sections[sections.length - 1] }
  })
}
