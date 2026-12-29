import { HALF_LENGTH, RADIUS as R, TIP_OFFSET } from './table.ts'
import { previewShot } from '../physics/index.ts'
import type { FlightPoint as GuidePoint, SightTrace } from '../physics/flight.ts'
export type { FlightPoint as GuidePoint } from '../physics/flight.ts'
import { railDistance } from '../physics/geometry.ts'
import type { Ball, Point, Shot } from './types.ts'

export const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
export function heading(angle: number): Point {
  return { x: Math.cos(angle), z: Math.sin(angle) }
}
export function towards(from: Point, to: Point): Point {
  return heading(Math.atan2(to.z - from.z, to.x - from.x))
}

/** Raise the shaft only as far as required for the cushion and balls behind the tip. */
export function cueLift(balls: readonly Ball[], shot: Shot) {
  const { x, z } = shot.direction
  const cue = balls[0], offset = shot.side * TIP_OFFSET * R
  const base = { x: cue.x - z * offset, z: cue.z + x * offset }
  const height = R * (1 + TIP_OFFSET * shot.vertical)
  const toRail = railDistance(base, { x: -x, z: -z }, 0)
  let angle = .035
  if (toRail < 1.49) angle = Math.max(angle, Math.atan2(.045 + .006 * toRail - height, Math.max(.022, toRail)))
  for (const b of balls) {
    if (!b.active || b.i === 0) continue
    const dx = base.x - b.x, dz = base.z - b.z
    const t = dx * x + dz * z
    if (t <= 0 || t > 1.49) continue
    const width = R + .005 + t * .006
    const h2 = width ** 2 - (dx * z - dz * x) ** 2
    if (h2 > 0) {
      // Tangent of the clearance circle in the vertical plane of the cue.
      const dr = R - height
      angle = Math.max(angle, Math.atan2(dr, t) + Math.asin(Math.min(1, Math.sqrt(h2 / (t * t + dr * dr)))))
    }
  }
  return Math.min(Math.PI / 3, angle)
}

/** Fade only the aiming annotation. Rules still need the true first contact. */
export function contactOpacity(distance: number) {
  if (distance > HALF_LENGTH) return 0
  const t = clamp((HALF_LENGTH - distance) / .45, 0, 1)
  return .04 + .96 * t * t * (3 - 2 * t)
}

function firstObstacle(balls: readonly Ball[], d: Point, cue: Point, skip = 0) {
  let distance = railDistance(cue, d, R)
  let object: Ball | undefined
  for (const other of balls) {
    if (!other.active || other.i === 0 || other.i === skip) continue
    const x = other.x - cue.x, z = other.z - cue.z
    const proj = x * d.x + z * d.z
    const size = (R * 2) ** 2 - (x * d.z - z * d.x) ** 2
    if (proj <= 0 || size < 0) continue
    const t = Math.max(0, proj - Math.sqrt(size))
    if (t <= distance) {
      distance = t
      object = other
    }
  }
  return { distance, object }
}

/** A geometric first hit, also used to find a legal opening sight. */
export function guide(balls: readonly Ball[], d: Point, cue: Point = balls[0]) {
  const { distance, object } = firstObstacle(balls, d, cue)
  const end = { x: cue.x + d.x * distance, z: cue.z + d.z * distance }
  return { end, object }
}

export interface Departure {
  /** White departure starts at the edge of the ghost, after contact. */
  leave: GuidePoint[]
  /** A radial gradient on the bed, clipped per ray against neighbouring balls. */
  sector: GuidePoint[]
  radius: number
}

/** Trim the first radius and fade out before the white's next contact.
 * Keep the sampled bend of a screw or follow stroke. */
function beyondGhost(points: GuidePoint[], limit: number) {
  const leave: GuidePoint[] = []
  const length = Math.min(limit, points[points.length - 1].at)
  if (length < R + .01) return leave
  const centre = points[0]
  let start = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const dx = b.x - a.x, dz = b.z - a.z
    const t = Math.min(1, (length - a.at) / (b.at - a.at))
    if (t <= 0) break
    if (!leave.length) {
      // On a curving shot, one radius of travel still lies inside the ring.
      const x = a.x - centre.x, z = a.z - centre.z
      const reach = dx * dx + dz * dz, dot = x * dx + z * dz
      if ((x + t * dx) ** 2 + (z + t * dz) ** 2 <= R * R) continue
      const edge = (Math.sqrt(dot * dot + reach * (R * R - x * x - z * z)) - dot) / reach
      start = a.at + (b.at - a.at) * edge
      leave.push({ x: a.x + dx * edge, z: a.z + dz * edge, at: 0 })
    }
    leave.push({ x: a.x + dx * t, z: a.z + dz * t, at: Math.min(b.at, length) - start })
    if (b.at >= length) break
  }
  return leave
}

function departures(balls: readonly Ball[], object: Ball, trace: SightTrace): Departure {
  const { objectDirection: out, cut, whiteSpeed, objectSpeed, incoming, outgoing } = trace
  const sector: GuidePoint[] = []
  // Use kinetic energy only as a visual cap. Every point on the white
  // band comes from the trial, including curved paths at high/low tip.
  const start = outgoing?.points[0], finish = outgoing?.points.at(-1)
  const backspin = out && start && finish && (finish.x - start.x) * out.x + (finish.z - start.z) * out.z < -.018
  const leave = outgoing ? beyondGhost(outgoing.points, backspin ? outgoing.distance : .41 * whiteSpeed ** 2) : []
  const room = Math.max(0, HALF_LENGTH - incoming.distance)
  let radius = 0
  if (out) {
    const angle = Math.atan2(out.z, out.x)
    const thin = Math.abs(cut)
    // A thinner contact is much more sensitive to a small aiming error.
    const spread = Math.min(.81, .065 + .48 * thin + .12 * thin ** 2)
    const reach = Math.min(room, .395 + .38 * Math.sin(thin) ** 2, .34 * objectSpeed ** 2)
    radius = Math.min(reach, firstObstacle(balls, out, object, object.i).distance)
    if (radius > R + .009) {
      const steps = 2 * Math.ceil(15 * spread)
      for (let i = 0; i <= steps; i++) {
        const d = heading(angle + spread * (1 - 2 * i / steps))
        const at = Math.min(radius, firstObstacle(balls, d, object, object.i).distance)
        sector.push({ x: object.x + d.x * at, z: object.z + d.z * at, at })
      }
    }
  }
  return { leave, sector, radius }
}

/** Both displays use the same brief, unrecorded trial. A short stroke
 * cannot show a hit the white never makes. Looking around has no effect. */
export function sightline(balls: readonly Ball[], shot: Shot) {
  const trace = previewShot(balls, shot, HALF_LENGTH)
  const path = trace.incoming.points
  const distance = trace.incoming.distance
  const end = path[path.length - 1]
  const object = trace.index === undefined ? undefined : balls[trace.index]
  const range = object ? Math.hypot(object.x - balls[0].x, object.z - balls[0].z) : Infinity
  const opacity = contactOpacity(Math.max(distance, range))
  const after = object && opacity ? departures(balls, object, trace) : undefined
  return { end, object, path, distance, opacity, cut: trace.cut, after }
}

/** Leave an angle on the outside red rather than shooting straight through the blue. */
export function firstAim(balls: readonly Ball[], targets: readonly Ball[], opening = false) {
  const cue = balls[0]
  if (opening && balls[15].active && balls[11].active) {
    const red = balls[cue.z > 0 ? 15 : 11]
    return towards(cue, { x: red.x, z: red.z + Math.sign(red.z) * R * 1.6 })
  }
  const near = targets.filter(b => b.active && b.i > 0).sort((a, b) =>
    Math.hypot(a.x - cue.x, a.z - cue.z) - Math.hypot(b.x - cue.x, b.z - cue.z))
  for (const b of near) {
    const d = towards(cue, b)
    if (guide(balls, d).object === b) return d
  }
  // A cluster can hide every centre while still exposing the outside reds.
  for (const b of near) {
    const a = Math.atan2(b.z - cue.z, b.x - cue.x)
    const edge = Math.asin(Math.min(1, (b.r + cue.r) / Math.hypot(b.x - cue.x, b.z - cue.z)))
    for (const cut of [.6, -.6, .9, -.9, .99, -.99]) {
      const d = heading(a + edge * cut)
      if (guide(balls, d).object === b) return d
    }
  }
  return towards(cue, near[0] ?? { x: 0, z: 0 })
}
