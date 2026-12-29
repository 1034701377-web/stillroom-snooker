import { HALF_LENGTH, RADIUS as R, TIP_OFFSET } from './table.ts'
import { firstFlight } from '../physics/flight.ts'
import { initialDirection } from '../physics/contact.ts'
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

/** A geometric aiming aid only. Spin, throw and rebounds are solved at strike time. */
export function guide(balls: readonly Ball[], d: Point, cue: Point = balls[0]) {
  const { distance, object } = firstObstacle(balls, d, cue)
  const end = { x: cue.x + d.x * distance, z: cue.z + d.z * distance }
  return contact(end, d, object)
}

function contact(end: Point, d: Point, object?: Ball) {
  if (!object) return { end }
  const normal = towards(end, object)
  const along = clamp(normal.x * d.x + normal.z * d.z, 0, 1)
  const len = Math.min(railDistance(object, normal, R), .29 * along + .035)
  const target = { x: object.x + normal.x * len, z: object.z + normal.z * len }
  const tangent = { x: end.x + (d.x - along * normal.x) * .22, z: end.z + (d.z - along * normal.z) * .22 }
  return { end, object, target, tangent }
}

/** Shared 3D and plan-view annotation. Never trace after the first cushion
 * or object, and keep the half-table limit in cloth distance. */
export function sightline(balls: readonly Ball[], shot: Shot, eye?: Point & { y: number }) {
  const flight = firstFlight(balls, shot, HALF_LENGTH)
  const direction = flight?.direction ?? initialDirection(shot)
  const hit = !flight || flight.extend ? guide(balls, direction, flight?.end)
    : contact(flight.end, direction, flight.object)
  const start = balls[0]
  const path = [{ x: start.x, z: start.z, at: 0 }]
  let distance = 0
  function append(point: Point) {
    const last = path[path.length - 1]
    const gap = Math.hypot(point.x - last.x, point.z - last.z)
    if (gap < 1e-7) return
    distance += gap
    if (last.at >= HALF_LENGTH) return
    const t = Math.min(1, (HALF_LENGTH - last.at) / gap)
    path.push({ x: last.x + (point.x - last.x) * t, z: last.z + (point.z - last.z) * t,
      at: Math.min(distance, HALF_LENGTH) })
  }
  if (flight) {
    flight.path.forEach(append)
    append(flight.end)
  }
  append(hit.end)
  const dx = (hit.object?.x ?? hit.end.x) - hit.end.x
  const dz = (hit.object?.z ?? hit.end.z) - hit.end.z
  const cut = hit.object ? Math.atan2(direction.x * dz - direction.z * dx, direction.x * dx + direction.z * dz) : 0
  const angle = Math.atan2(direction.z, direction.x)
  const opacity = hit.object ? contactOpacity(distance) : 0
  if (hit.object && opacity && hit.target) {
    const b = hit.object, out = towards(hit.end, b)
    let reach = Math.hypot(hit.target.x - b.x, hit.target.z - b.z)
    if (eye) {
      // Along the sight axis a short mark on the cloth is hidden by the
      // object ball. Project the departure at ball height. Aim for another
      // 0.8 visible radii past its silhouette, allowing for foreshortening.
      const x = b.x - eye.x, y = b.y - eye.y, z = b.z - eye.z
      const range = Math.hypot(x, y, z)
      const parallel = x * out.x + z * out.z
      const perpendicular = Math.hypot(y, x * out.z - z * out.x)
      const apparent = R * 1.8
      const length = apparent * range / Math.max(.001, perpendicular - apparent * parallel / range)
      reach = Math.max(reach, Math.min(length, .90))
    }
    const stop = firstObstacle(balls, out, b, b.i)
    reach = Math.min(reach, stop.distance)
    hit.target = { x: b.x + out.x * reach, z: b.z + out.z * reach }
  }
  return { ...hit, path, distance, opacity, angle, cut }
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
