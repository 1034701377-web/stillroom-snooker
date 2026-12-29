import { clamp, guide } from '../game/aim.ts'
import type { Ball, Shot } from '../game/types.ts'
import { TIP_OFFSET } from '../game/table.ts'
import { cueSpeed } from '../physics/contact.ts'

export const readyGap = (power: number) => .016 + .016 * power
export const drawGap = (power: number) => .022 + .201 * power
export const drawMs = 185, holdMs = 30, deliveryMs = 90
export const contactMs = drawMs + holdMs + deliveryMs
export const riseMs = 180
export const lowerMs = 475, standMs = 550

export function smooth(t: number) {
  const f = clamp(t, 0, 1)
  return f * f * (3 - 2 * f)
}

/** A single displacement function on both sides of contact. The tip's
 * terminal velocity matches the one used to adjudicate double hits. */
export function cueMotion(balls: Ball[], shot: Shot) {
  const { power, elevation, vertical } = shot
  const rest = readyGap(power), draw = drawGap(power)
  const speed = .66 * cueSpeed(power)
  const cue = balls[0], { end } = guide(balls, shot.direction)
  const path = Math.hypot(end.x - cue.x, end.z - cue.z)
  const cloth = cue.r + (cue.y + vertical * cue.r * TIP_OFFSET * Math.cos(elevation) - .005) /
    Math.max(.001, Math.sin(elevation))
  const follow = Math.max(0, Math.min(.104, speed * .024, path * .72, cloth))
  const duration = 3 * follow / Math.max(speed, .001)
  return (seconds: number) => {
    const ms = 1000 * seconds
    if (ms <= -deliveryMs) return rest + (draw - rest) * smooth((contactMs + ms) / drawMs)
    if (ms < 0) {
      const p = 1 + ms / deliveryMs
      return draw * (1 - smooth(p)) + speed * (deliveryMs / 1000) * p * p * (1 - p)
    }
    if (!ms) return 0
    const progress = duration ? Math.min(1, seconds / duration) : 1
    const retract = smooth((ms - 94) / 225)
    return -follow * (1 - (1 - progress) ** 3) * (1 - retract) + .105 * retract
  }
}
