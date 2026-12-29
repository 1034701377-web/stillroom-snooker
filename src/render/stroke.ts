import { clamp, guide } from '../game/aim.ts'
import type { Ball, Point, Shot } from '../game/types.ts'
import type { Stroke } from '../game/replay.ts'
import { TIP_OFFSET } from '../game/table.ts'
import { cueSpeed } from '../physics/contact.ts'

export const readyGap = (power: number) => .016 + .016 * power
export const drawGap = (power: number) => .022 + .201 * power
export const drawMs = 185, holdMs = 30, deliveryMs = 90
export const contactMs = drawMs + holdMs + deliveryMs
export const riseMs = 202
export const lowerMs = 475, standMs = 570

/** Keep a close object in sight through its first rebound or rattle. Never
 * follow a return across the table, a break, or a ball outside the shot line.
 * This changes only the camera clock, not the speed of the replay. */
export function watchContact({ before, shot, sim }: Stroke) {
  const id = sim.firstHits[0], cue = before.balls[0], object = before.balls[id]
  if (!object || sim.firstHits.length !== 1 || Math.hypot(object.x - cue.x, object.z - cue.z) > 1.25) return riseMs
  let wait = riseMs, struck = false, sample = 0
  for (const e of sim.events) {
    if (e.t > .96) break
    if (e.kind === 'ball' && (e.i === id || e.j === id)) {
      if (struck) break
      struck = true
      continue
    }
    if (!struck || e.i !== id || (e.kind !== 'cushion' && e.kind !== 'leather' && e.kind !== 'pot')) continue
    while (sample < sim.frames.length && sim.frames[sample].t < e.t) sample++
    const at = sim.frames[sample]?.xyz
    if (!at) break
    const x = at[3 * id] - cue.x, z = at[3 * id + 2] - cue.z
    const d = shot.direction, ahead = x * d.x + z * d.z
    if (ahead < .05 || Math.abs(x * d.z - z * d.x) > .52 * ahead + .12) break
    wait = Math.max(wait, e.t * 1000 + 160)
    if (e.pocket === undefined || e.kind === 'pot') break
  }
  return wait
}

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
