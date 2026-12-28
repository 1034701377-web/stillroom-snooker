// Adapted from PCOL Snooker Enhancements, src/rules-core.js. All positions
// use this game's own table and stable rack indices. Distances are in metres.
import { BAULK, D_RADIUS, HALF_LENGTH, HALF_WIDTH, RADIUS, SPOTS } from '../game/table.ts'
import type { Ball, Point } from '../game/types.ts'

export const RED = 1 << 1
export const COLOURS = 252
const TOUCH = .0002
const GAP = .00002
const EPS = 1e-9

export function touching(balls: Ball[]): number[] {
  const cue = balls[0]
  if (!cue.active) return []
  return balls.filter(b => b.n && b.active &&
    Math.hypot(cue.x - b.x, cue.y - b.y, cue.z - b.z) <= cue.r + b.r + TOUCH).map(b => b.i)
}

export function legalD(balls: Ball[], p: Point): boolean {
  return p.x <= BAULK + EPS && Math.hypot(p.x - BAULK, p.z) <= D_RADIUS + EPS &&
    balls.every(b => !b.active || !b.n || Math.hypot(p.x - b.x, p.z - b.z) > RADIUS + b.r + 1e-6)
}

export function* handSpots(balls: Ball[], rings = 8) {
  const initial = { x: BAULK - .052, z: .178 }
  if (legalD(balls, initial)) yield initial
  for (let ring = 0; ring <= rings; ring++) {
    const radius = D_RADIUS * ring / rings
    for (let j = 0; j <= (ring ? 4 * rings : 0); j++) {
      const angle = (j - 2 * rings) * Math.PI / (4 * rings)
      const p = { x: BAULK - radius * Math.cos(angle), z: radius * Math.sin(angle) }
      if (legalD(balls, p)) yield p
    }
  }
}

/** Mutates only the new, private post-shot rack. */
export function putInHand(balls: Ball[]) {
  const p = handSpots(balls).next().value
  if (!p) throw new Error('No clear position in the D')
  Object.assign(balls[0], p, { active: true, y: RADIUS })
}

// Project occupied discs onto the longitudinal line through the own spot.
// Follow their union towards Black first, back towards baulk only if full.
function spotOnLine(balls: Ball[], ball: Ball): Point {
  const spot = SPOTS[ball.n]
  const ranges: [number, number][] = []
  for (const b of balls) {
    if (!b.active || b.i === ball.i) continue
    const width2 = (ball.r + b.r + GAP) ** 2 - (b.z - spot.z) ** 2
    if (width2 <= 0) continue
    const h = Math.sqrt(width2)
    ranges.push([b.x - h, b.x + h])
  }
  ranges.sort((a, b) => a[0] - b[0])
  let x = spot.x
  for (const [left, right] of ranges) if (x > left && x < right) x = right
  if (x > HALF_LENGTH - ball.r - GAP) {
    x = spot.x
    for (let i = ranges.length - 1; i >= 0; i--) {
      const [left, right] = ranges[i]
      if (x > left && x < right) x = left
    }
  }
  return { x, z: spot.z }
}

/** Prioritise own spots, then highest vacant spot, then nearest legal point on the line. */
export function respot(balls: Ball[], indices: number[]) {
  const waiting: Ball[] = []
  for (const i of indices) balls[i].active = false
  const clear = (p: Point) => balls.every(b =>
    !b.active || Math.hypot(b.x - p.x, b.z - p.z) >= RADIUS + b.r + GAP)
  const place = (b: Ball, p: Point) => Object.assign(b, p, { y: b.r, active: true })
  for (const i of indices) {
    const b = balls[i]
    if (clear(SPOTS[b.n])) place(b, SPOTS[b.n])
    else waiting.push(b)
  }
  for (const b of waiting.sort((a, b) => b.n - a.n)) {
    let n = 7
    while (n >= 2 && !clear(SPOTS[n])) n--
    place(b, n >= 2 ? SPOTS[n] : spotOnLine(balls, b))
  }
}

/** Distance to first contact with an expanded disc along a unit direction. */
function entry(x: number, z: number, radius: number, dx: number, dz: number) {
  const along = x * dx + z * dz
  const disc = radius * radius - (x * dz - z * dx) ** 2
  if (disc < -1e-12) return Infinity
  const h = Math.sqrt(Math.max(0, disc))
  return along + h > EPS ? Math.max(0, along - h) : Infinity
}

// Nomination is based solely on pre-stroke aim. A tangency, tie, obstruction
// or touching ball leaves the choice to the player.
export function inferColour(balls: Ball[], direction?: Point): number | null {
  if (!direction) return null
  const length = Math.hypot(direction.x, direction.z)
  if (!Number.isFinite(length) || length < EPS) return null
  const dx = direction.x / length, dz = direction.z / length, cue = balls[0]
  let best = Infinity, second = Infinity, value: number | null = null
  for (const b of balls) {
    if (!b.active || !b.n) continue
    const x = b.x - cue.x, z = b.z - cue.z, r = cue.r + b.r
    if (Math.hypot(x, z) <= r + (b.n > 1 ? TOUCH : EPS)) return null
    const t = entry(x, z, r, dx, dz)
    if (t < best) {
      second = best
      best = t
      value = b.n >= 2 && r * r - (x * dz - z * dx) ** 2 > 1e-12 ? b.n : null
    } else if (t < second) second = t
  }
  return second - best < 1e-7 ? null : value
}

/** Both extreme edges of at least one ball on must be clear. Other balls on
 * and cushions cannot cause a snooker. A nominated free ball must be an
 * effective blocker for every target to cause the free-ball safety foul. */
export function snooker(balls: Ball[], mask: number, cue: Point = balls[0]) {
  const blockers = balls.filter(b => b.active && b.n && !(mask & (1 << b.n)))
  let effective: number[] | undefined
  let touchingTarget = false
  for (const target of balls) {
    if (!target.active || !target.n || !(mask & (1 << target.n))) continue
    const x = target.x - cue.x, z = target.z - cue.z
    const d = Math.hypot(x, z), r = RADIUS + target.r
    if (d <= r + EPS) { touchingTarget = true; continue }
    const travel = Math.sqrt(d * d - r * r)
    const nearest: number[] = []
    for (const sign of [-1, 1]) {
      const dx = (x * travel - sign * z * r) / (d * d)
      const dz = (z * travel + sign * x * r) / (d * d)
      let closest = Infinity
      const edge: number[] = []
      for (const b of blockers) {
        const bx = b.x - cue.x, bz = b.z - cue.z, radius = RADIUS + b.r
        if ((bx * dz - bz * dx) ** 2 >= radius * radius - EPS ||
            entry(bx, bz, radius, dx, dz) >= travel - EPS) continue
        const dist = Math.hypot(bx, bz)
        if (dist < closest - EPS) { closest = dist; edge.length = 0 }
        if (dist <= closest + EPS) edge.push(b.i)
      }
      for (const i of edge) if (!nearest.includes(i)) nearest.push(i)
    }
    if (!nearest.length) return { snookered: false, effective: [] as number[] }
    effective = effective ? effective.filter(i => nearest.includes(i)) : nearest
  }
  if (!effective || touchingTarget) return { snookered: null, effective: [] as number[] }
  return { snookered: true, effective }
}

// A single clear position disproves a snooker from hand. Finite sampling
// cannot prove all positions obscured, so that decision goes to the referee.
export function freeBallAfterFoul(balls: Ball[], mask: number, inHand: boolean): boolean | null {
  if (!inHand) return snooker(balls, mask).snookered
  for (const p of handSpots(balls)) if (snooker(balls, mask, p).snookered === false) return false
  return null
}

function interior(p: Point) {
  return Math.abs(p.x) + RADIUS < HALF_LENGTH && Math.abs(p.z) + RADIUS < HALF_WIDTH
}

/** For a miss, distinguish a full central contact from any visible sliver.
 * As in the source referee, a path on a pocket jaw is left for review. */
export function visibility(balls: Ball[], mask: number, nominee: number | null): 'full' | 'thin' | 'review' {
  const cue = balls[0]
  if (!interior(cue)) return 'review'
  const discs = balls.filter(b => b.active && b.n).map(b => ({
    x: b.x - cue.x, z: b.z - cue.z, r: cue.r + b.r,
    on: nominee !== null ? b.i === nominee : !!(mask & (1 << b.n))
  }))
  for (const target of discs) {
    if (!target.on) continue
    const d = Math.hypot(target.x, target.z), t = d - target.r
    if (t <= TOUCH) return 'full'
    const dx = target.x / d, dz = target.z / d
    if (!interior({ x: cue.x + dx * t, z: cue.z + dz * t })) continue
    // For central contact on a red, another red cannot hide it.
    if (!discs.some(b => b !== target && !(mask === RED && nominee === null && b.on) &&
        entry(b.x, b.z, b.r, dx, dz) <= t + EPS)) return 'full'
  }

  // First-contact order only changes at tangents and intersections of
  // expanded discs. Test these boundaries and a witness in every open cell.
  const angles: number[] = []
  const add = (a: number) => angles.push(a < 0 ? a + 2 * Math.PI : a)
  for (let i = 0; i < discs.length; i++) {
    const a = discs[i], d = Math.hypot(a.x, a.z)
    if (d >= a.r - EPS) {
      const mid = Math.atan2(a.z, a.x), half = Math.asin(Math.min(1, a.r / d))
      add(mid - half)
      add(mid + half)
      add(mid)
    }
    for (let j = 0; j < i; j++) {
      const b = discs[j]
      const dx = b.x - a.x, dz = b.z - a.z, dist = Math.hypot(dx, dz)
      if (dist < EPS || dist > a.r + b.r || dist < Math.abs(a.r - b.r)) continue
      const along = (a.r ** 2 - b.r ** 2 + dist ** 2) / (2 * dist)
      const height = Math.sqrt(Math.max(0, a.r ** 2 - along ** 2))
      const x = a.x + along * dx / dist, z = a.z + along * dz / dist
      add(Math.atan2(z + height * dx / dist, x - height * dz / dist))
      add(Math.atan2(z - height * dx / dist, x + height * dz / dist))
    }
  }
  function seesTarget(angle: number) {
    const dx = Math.cos(angle), dz = Math.sin(angle)
    let on = Infinity, other = Infinity
    for (const b of discs) {
      const hit = entry(b.x, b.z, b.r, dx, dz)
      if (b.on) on = Math.min(on, hit)
      else other = Math.min(other, hit)
    }
    return on > EPS && on + EPS < other && interior({ x: cue.x + dx * on, z: cue.z + dz * on })
  }
  angles.sort((a, b) => a - b)
  for (let i = 0; i < angles.length; i++) {
    const next = angles[i + 1] ?? (angles[0] + 2 * Math.PI)
    if (seesTarget(angles[i]) || seesTarget((angles[i] + next) / 2)) return 'thin'
  }
  return 'review'
}
