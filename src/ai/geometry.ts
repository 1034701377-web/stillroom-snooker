// Adapted from PCOL Snooker Enhancements search-geometry and tactical-policy.
// This table has rounded jaws. Aim between their centres, with a cut-dependent
// allowance for throw. The simulation, never this construction, decides a pot.
import { HALF_LENGTH, HALF_WIDTH, POCKETS, RADIUS } from '../game/table.ts'
import type { Frame } from '../game/frame.ts'
import type { Ball, Point } from '../game/types.ts'
import { BALL_FRICTION } from '../physics/contact.ts'
import { knuckles } from '../physics/geometry.ts'
import { targets } from '../rules/index.ts'

export const diameter = 2 * RADIUS
export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z)
export const dot = (a: Point, b: Point) => a.x * b.x + a.z * b.z
export const cross = (a: Point, b: Point) => a.x * b.z - a.z * b.x
export const offset = (a: Point, b: Point, t: number) => ({ x: a.x + b.x * t, z: a.z + b.z * t })
export const railGap = (p: Point) => Math.min(HALF_LENGTH - Math.abs(p.x), HALF_WIDTH - Math.abs(p.z)) - RADIUS
export function unit(a: Point, b: Point): Point {
  const d = distance(a, b) || 1
  return { x: (b.x - a.x) / d, z: (b.z - a.z) / d }
}
export function rotate(d: Point, a: number): Point {
  const c = Math.cos(a), s = Math.sin(a)
  return { x: c * d.x - s * d.z, z: s * d.x + c * d.z }
}

export function clear(balls: Ball[], a: Point, b: Point, skip = -1, skip2 = -1): boolean {
  const x = b.x - a.x, z = b.z - a.z
  const len2 = x * x + z * z
  if (len2 < 1e-12) return true
  for (const ball of balls) {
    if (!ball.active || !ball.i || ball.i === skip || ball.i === skip2) continue
    const u = ball.x - a.x, v = ball.z - a.z
    const t = clamp((x * u + z * v) / len2)
    const dx = u - t * x, dz = v - t * z
    if (dx * dx + dz * dz < (diameter - .00001) ** 2) return false
  }
  return true
}

/** Signed fraction of one ball diameter across the contact disc. */
export function thinLine(balls: Ball[], cue: Point, target: Ball, thin: number): Point | null {
  const length = distance(cue, target)
  const direction = rotate(unit(cue, target), Math.asin(clamp(thin * diameter / length, -1, 1)))
  const along = Math.sqrt(Math.max(0, length ** 2 - (thin * diameter) ** 2))
  const contact = offset(cue, direction, along - diameter * Math.sqrt(1 - thin ** 2))
  return clear(balls, cue, contact, target.i) ? direction : null
}

export function visible(balls: Ball[], cue: Point, on: Ball[]) {
  return on.some(t => thinLine(balls, cue, t, 0) || thinLine(balls, cue, t, -.96) || thinLine(balls, cue, t, .96))
}

export function options(frame: Frame) {
  if (frame.freeBall && !frame.freeBallDeclined && frame.freeBallNominee === null)
    return frame.balls.filter(b => b.active && b.i)
  return targets(frame)
}

export function worth(frame: Frame, target: Ball) {
  return (frame.ballOn & (1 << target.n)) ? target.n : Math.log2(frame.ballOn)
}

const mouths = POCKETS.map(p => {
  const [a, b] = [...knuckles].sort((u, v) => distance(p, u) - distance(p, v))
  return {
    x: .5 * (a.x + b.x), z: .5 * (a.z + b.z),
    dx: .5 * (b.x - a.x), dz: .5 * (b.z - a.z), r: a.r + RADIUS
  }
})

export function pocketLine(target: Point, pocket: number) {
  const m = mouths[pocket]
  const aim = distance(target, m) > .045 ? m : POCKETS[pocket]
  const normal = unit(target, aim)
  const width = Math.abs(m.dx * normal.z - m.dz * normal.x) - m.r
  return { aim, normal, width }
}

export interface Lane {
  target: Ball
  pocket: number
  kind: 'attack' | 'plant' | 'double'
  direction: Point
  contact: Point
  normal: Point
  cut: number
  cueLength: number
  length: number
  quality: number
}

export function contactLine(balls: Ball[], cue: Point, target: Ball, normal: Point) {
  const first = unit(cue, offset(target, normal, -diameter))
  if (dot(first, normal) < .16) return null
  const compensated = rotate(normal, -BALL_FRICTION * cross(normal, first))
  const contact = offset(target, compensated, -diameter)
  if (railGap(contact) < -.001 || !clear(balls, cue, contact, target.i)) return null
  const direction = unit(cue, contact)
  const cut = dot(direction, compensated), cueLength = distance(cue, contact)
  if (cut < .15 || cueLength < .0002) return null
  return { target, contact, direction, normal: compensated, cut, cueLength }
}

/** Half-width of the available incoming cue angle, propagated through a cut. */
export function tolerance(cueLength: number, length: number, cut: number, width: number) {
  const halfWidth = clamp(width + .0035, .002, .024)
  return Math.atan2(halfWidth * diameter * cut, Math.max(.005, cueLength * length))
}

export function lanes(frame: Frame, cue: Point, on: Ball[], plants = false, angle = .00101): Lane[] {
  const balls = frame.balls, routes: Lane[] = []
  for (const target of on) {
    for (let pocket = 0; pocket < mouths.length; pocket++) {
      const { aim, normal, width } = pocketLine(target, pocket)
      if (width < -.009 || !clear(balls, target, aim, target.i)) continue
      const length = distance(target, aim)
      const line = contactLine(balls, cue, target, normal)
      if (line) {
        const { cueLength, cut } = line
        const accuracy = tolerance(cueLength, length, cut, width) /
          (Math.sqrt(3) * angle * (1 + .5 * cueLength + 2 * (1 - cut)))
        const shape = Math.sqrt(cut) / (1 + .15 * (cueLength + length))
        routes.push({ ...line, pocket, length, quality: shape * clamp(accuracy), kind: 'attack' })
      }
      if (!plants || target.n !== 1 || frame.ballOn !== 2) continue
      const ghost = offset(target, normal, -diameter)
      for (const hit of on) {
        if (hit.i === target.i || hit.n !== 1 || distance(hit, target) > .42) continue
        const toGhost = unit(hit, ghost), transfer = dot(toGhost, normal)
        if (transfer < .62 || !clear(balls, hit, ghost, hit.i, target.i)) continue
        const first = contactLine(balls, cue, hit, toGhost)
        if (!first) continue
        const gap = distance(hit, ghost)
        const quality = .4 * transfer ** 2 * first.cut / (1 + 5 * gap + length)
        routes.push({ ...first, pocket, length: gap + 2 * length / transfer ** 2, quality, kind: 'plant' })
      }
    }
  }
  const rank = (r: Lane) => r.quality * (2 + worth(frame, r.target))
  return routes.sort((a, b) => rank(b) - rank(a))
}

/** Estimate fast access to the next ball without replaying an entire break. */
export function layout(frame: Frame, angle?: number) {
  const cue = frame.balls[0], on = targets(frame)
  const routes = cue.active ? lanes(frame, cue, on, false, angle) : []
  const best = routes[0]
  const other = best && routes.find(r => r.target.i !== best.target.i)
  return {
    best, quality: best?.quality ?? 0, alternative: other?.quality ?? 0,
    hidden: !best && cue.active && on.length > 0 && !visible(frame.balls, cue, on)
  }
}
