import { railDistance } from '../physics/geometry.ts'
import { RADIUS as R, TIP_OFFSET } from './table.ts'
import type { Ball, Point, Shot } from './types.ts'

// All lengths in metres. The bridge is a pivot, not a second striking point.
const reach = .66, rise = .023125, travel = R * TIP_OFFSET
const length = 1.49, shaftClearance = .010, cushionHeight = .050
export const normalLift = Math.atan2(rise, reach)

/** With side the tip moves across the white while the bridge stays put.
 * The player's line and the horizontal projection of the wood diverge. */
export function shaftDirection({ x, z }: Point, side: number, angle: number) {
  if (!side) return { x, z }
  const skew = side * travel / (reach * Math.cos(angle))
  const scale = 1 / Math.hypot(1, skew)
  return { x: scale * (x - z * skew), z: scale * (z + x * skew) }
}

/** Resolve manual input without overwriting the chosen tip. Work in the
 * vertical plane of the shaft. The bridge pivots about the requested
 * contact as the wheel lifts it, including when side has been applied. */
export function addressShot(balls: readonly Ball[], shot: Shot, lift = 0): Shot {
  const cue = balls[0], { x, z } = shot.direction
  const side = travel * shot.side, tip = travel * shot.vertical
  const extra = Math.min(Math.PI / 4, Math.max(0, lift))
  const vx = tip * Math.sin(extra), vy = tip * Math.cos(extra)
  const slope = Math.atan2(rise - tip, reach) + extra
  const run = reach * Math.cos(extra) - (rise - tip) * Math.sin(extra)
  const skew = side / run, c = 1 / Math.sqrt(1 + skew * skew)
  const offset = side - skew * vx
  const angle = side ? Math.atan(c * Math.tan(slope)) : slope
  const ca = Math.cos(angle), sa = Math.sin(angle)
  const extent = Math.sqrt(Math.max(0, travel * travel - side * side))
  const room = Math.max(0, extent - tip)
  const up = Math.cos(slope), forward = Math.sin(slope) / c
  const line = { x: c * (z * skew - x), z: -c * (x * skew + z) }
  const rear = railDistance({ x: cue.x - z * offset, z: cue.z + x * offset }, line, 0)
  let elevation = angle, shift = 0

  // At the nose, slide the tip up until the shaft clears the top.
  // If that would exceed the tip disc, pivot at its upper edge.
  if (rear < length) {
    const d = rear + vx / c, h = cushionHeight - R - vy
    const need = h - d * sa / ca
    shift = Math.min(room, Math.max(0, need))
    if (need > room) elevation = Math.max(angle, Math.atan2(h - room * up, d + room * forward))
  }
  for (const b of balls) {
    if (!b.active || !b.i) continue
    const dx = cue.x - b.x, dz = cue.z - b.z
    const along = dx * x + dz * z
    if (along <= 0 || along > length) continue
    const across = dx * z - dz * x - offset
    const width = c * (across + skew * along)
    const section = (b.r + shaftClearance) ** 2 - width * width
    if (section <= 0) continue
    const d = c * (along - skew * across) + vx / c
    const h = Math.sqrt(section)
    // The required separation is measured normal to the shaft.
    const need = (h - d * sa - vy * ca) * up / ca
    if (need <= shift) continue
    shift = Math.min(room, need)
    if (need <= room) continue
    const back = d + room * forward, y = vy + room * up
    const tangent = Math.asin(Math.min(1, h / Math.hypot(back, y))) - Math.atan2(y, back)
    elevation = Math.max(elevation, tangent)
  }
  elevation = Math.min(Math.PI / 3, elevation)
  // Preserve the player's own spin scale on an unobstructed stroke.
  if (!shift && elevation === angle) return { ...shot, elevation }
  const centre = (vy + shift * up) * Math.cos(elevation) + (vx / c + shift * forward) * Math.sin(elevation)
  const vertical = Math.max(-extent, Math.min(extent, centre)) / travel
  return { ...shot, elevation, vertical }
}

/** A planned shot specifies its actual striking point. Raise the shaft
 * for its taper without automatically substituting follow for screw. */
export function cueLift(balls: readonly Ball[], shot: Shot, lift = 0) {
  const { x, z } = shot.direction
  const cue = balls[0], offset = shot.side * TIP_OFFSET * R
  const base = { x: cue.x - z * offset, z: cue.z + x * offset }
  const height = R * (1 + TIP_OFFSET * shot.vertical)
  const toRail = railDistance(base, { x: -x, z: -z }, 0)
  let angle = Math.atan2(rise - R * TIP_OFFSET * shot.vertical, Math.hypot(reach, offset))
    + Math.min(Math.PI / 4, Math.max(0, lift))
  if (toRail < length) angle = Math.max(angle, Math.atan2(.045 + .006 * toRail - height, Math.max(.022, toRail)))
  for (const b of balls) {
    if (!b.active || b.i === 0) continue
    const dx = base.x - b.x, dz = base.z - b.z
    const t = dx * x + dz * z
    if (t <= 0 || t > length) continue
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
