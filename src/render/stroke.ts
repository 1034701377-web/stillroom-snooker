import { clamp, guide } from '../game/aim.ts'
import type { Ball, Point, Shot } from '../game/types.ts'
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
export const lowerMs = 475, standMs = 570

export function smooth(t: number) {
  const f = clamp(t, 0, 1)
  return f * f * (3 - 2 * f)
}

export const normalPitch = .236

/** Stand a little higher over a very short shot. Use a broad cone with
 * a flat centre, independent of the guide's current first hit. The eye
 * stays still while the player feathers across either edge of a red. */
export function sightPitch(balls: readonly Ball[], direction: Point) {
  const white = balls[0]
  let close = 0
  for (const ball of balls) {
    if (!ball.active || !ball.i) continue
    const x = ball.x - white.x, z = ball.z - white.z
    const forward = x * direction.x + z * direction.z
    if (forward <= 0) continue
    const distance = Math.hypot(x, z)
    if (distance >= .42) continue
    const alignment = smooth((forward / distance - .35) / .51)
    close = Math.max(close, alignment * smooth((.42 - distance) / .36))
  }
  return normalPitch + .35 * close
}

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
