import { HALF_LENGTH, HALF_WIDTH, POCKETS, RADIUS } from '../game/table.ts'
import type { Ball, Point } from '../game/types.ts'
import { clear, contactLine, distance, pocketLine, unit } from './geometry.ts'
import type { Lane } from './geometry.ts'

type Wall = { axis: 'x' | 'z', at: number }
const walls: Wall[] = [-1, 1].flatMap(s => [
  { axis: 'x', at: s * (HALF_LENGTH - RADIUS) },
  { axis: 'z', at: s * (HALF_WIDTH - RADIUS) }
])

// Reflect the destination through each cushion in reverse order. Stretching
// the normal accounts approximately for the lost rebound speed. A ray through
// a jaw is discarded because the actual cushion normal changes there.
function reflected(from: Point, to: Point, sequence: Wall[], ratio: number) {
  const images: Point[] = [to]
  for (let i = sequence.length - 1; i >= 0; i--) {
    const { axis, at } = sequence[i], dest = images[0]
    images.unshift({ ...dest, [axis]: at + (at - dest[axis]) / ratio })
  }
  let a = from
  const path: Point[] = []
  for (const [i, { axis, at }] of sequence.entries()) {
    const b = images[i], t = (at - a[axis]) / (b[axis] - a[axis])
    if (!(t > 0 && t < 1)) return null
    a = { x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) }
    if (axis === 'x' ? Math.abs(a.z) >= HALF_WIDTH - .094
      : Math.abs(a.x) >= HALF_LENGTH - .094 || Math.abs(a.x) < .09) return null
    path.push(a)
  }
  return path
}

export function banks(balls: Ball[], cue: Point, on: Ball[], depth: number) {
  const result: { target: Ball, direction: Point, cost: number, length: number }[] = []
  // A shallow one-rail path is especially sensitive to the rebound ratio.
  // Sample this common escape more finely than the multi-cushion fallback.
  const ratios = depth === 1 ? [.83, .74, .855, .94, .66, 1] : [.74, .87, .60, 1]
  function paths(sequence: Wall[]) {
    if (sequence.length < depth) {
      for (const wall of walls) if (sequence.at(-1) !== wall) paths([...sequence, wall])
      return
    }
    for (const target of on) {
      for (const ratio of ratios) {
        const path = reflected(cue, target, sequence, ratio)
        if (!path || !clear(balls, path.at(-1)!, target, target.i)) continue
        let last = cue, length = 0
        for (const [i, p] of path.entries()) {
          if (!clear(balls, last, p)) { length = Infinity; break }
          length += distance(last, p) * 1.7 ** i
          last = p
        }
        if (!Number.isFinite(length)) continue
        length += distance(last, target) * 1.7 ** depth
        const cost = length + Math.abs(.83 - ratio) * 3
        result.push({ target, direction: unit(cue, path[0]), length, cost })
      }
    }
  }
  paths([])
  return result.sort((a, b) => a.cost - b.cost)
}

/** One-cushion object-ball routes when the direct pockets are closed. */
export function doubles(balls: Ball[], cue: Point, on: Ball[]) {
  const routes: Lane[] = []
  for (const target of on) {
    for (const [pocket, p] of POCKETS.entries()) {
      for (const wall of walls) {
        if (p[wall.axis] * wall.at > 0) continue
        const bounce = reflected(target, p, [wall], .84)?.[0]
        if (!bounce || pocketLine(bounce, pocket).width < -.003) continue
        const length = distance(target, bounce) + distance(bounce, p) * 1.55
        if (length > 4 || !clear(balls, target, bounce, target.i) || !clear(balls, bounce, p, target.i)) continue
        const line = contactLine(balls, cue, target, unit(target, bounce))
        if (!line || line.cut < .48) continue
        routes.push({ ...line, kind: 'double', pocket, length, quality: .12 * line.cut / (1 + length) })
      }
    }
  }
  return routes.sort((a, b) => b.quality - a.quality)
}
