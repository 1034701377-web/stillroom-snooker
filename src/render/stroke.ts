import { clamp, guide } from '../game/aim.ts'
import type { Ball, Shot } from '../game/types.ts'
import { TIP_OFFSET } from '../game/table.ts'
import { cueSpeed } from '../physics/delivery.ts'

// Set the tip at the same mark on every shot. Power changes the length
// of the backswing only when the player actually draws the cue.
export const readyGap = (_power: number) => .015
// Keep touch shots short and the full draw in the normal cue view.
// The cubic delivery needs draw >= speed * deliverySeconds / 3 to
// move forward from rest without first backing up.
export const drawGap = (power: number) => .016 + power * (.12 + .06 * power)
export const drawMs = 185, holdMs = 30, deliveryMs = 90
export const contactMs = drawMs + holdMs + deliveryMs
// Recovery depends only on the delivery. The player can move throughout.
export const riseMs = 410
// W/S share the same phase for the player's eye and the hand carrying the cue.
export const lowerMs = 1180, standMs = 1220

export function smooth(t: number) {
  const f = clamp(t, 0, 1)
  return f * f * (3 - 2 * f)
}

export const normalPitch = .236

// The player controls the height of the head. Nearby balls and automatic
// bridge clearance can change the shaft angle without moving the horizon.
export const sightPitch = (lift: number) => normalPitch + .86 * lift

/** A single displacement function on both sides of contact. The tip's
 * terminal velocity matches the one used to adjudicate double hits. */
export function cueMotion(balls: Ball[], shot: Shot) {
  const { power, elevation, vertical } = shot
  const rest = readyGap(power), draw = drawGap(power)
  const speed = .66 * cueSpeed(power, vertical, shot.side)
  const cue = balls[0], { end } = guide(balls, shot.direction)
  const path = Math.hypot(end.x - cue.x, end.z - cue.z)
  const cloth = cue.r + (cue.y + vertical * cue.r * TIP_OFFSET * Math.cos(elevation) - .005) /
    Math.max(.001, Math.sin(elevation))
  // Even a feather touch has a finite tip velocity. Shorten the delivery
  // at the very bottom of the scale so the shaft does not push through it.
  const follow = Math.max(0, Math.min(.104, speed * .024 * Math.min(1, .18 + 6 * power), path * .72, cloth))
  const duration = 3 * follow / Math.max(speed, .001)
  // Return halfway from address to full draw. A feather touch needs
  // very little movement to recover.
  const recovery = (rest + draw) / 2
  return (seconds: number) => {
    const ms = 1000 * seconds
    if (ms < -deliveryMs - holdMs) return rest + (draw - rest) * smooth((contactMs + ms) / drawMs)
    if (ms <= -deliveryMs) return draw
    if (ms < 0) {
      const p = 1 + ms / deliveryMs
      return draw * (1 - smooth(p)) + speed * (deliveryMs / 1000) * p * p * (1 - p)
    }
    if (!ms) return 0
    const progress = duration ? Math.min(1, seconds / duration) : 1
    const retract = smooth((ms - 115) / 245)
    return -follow * (1 - (1 - progress) ** 3) * (1 - retract) + recovery * retract
  }
}
