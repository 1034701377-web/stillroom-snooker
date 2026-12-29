// Outside-red and two-way probes adapted from our userscript. These pace
// brackets are for Stillroom's cushions and are checked in the live solver.
import { cueLift, normalLift } from '../game/bridge.ts'
import type { Frame } from '../game/frame.ts'
import { BAULK, HALF_LENGTH, HALF_WIDTH } from '../game/table.ts'
import type { Ball, Point } from '../game/types.ts'
import { cueSpeed, powerForSpeed } from '../physics/index.ts'
import { RED } from '../rules/index.ts'
import { clamp, clear, diameter, distance, offset, railGap, thinLine, unit, type Lane } from './geometry.ts'
import type { Candidate, Plan } from './types.ts'

// The white carries farther off the end and side cushions. Convert both
// ends of the bracket in ball speed, before adding any delivery error.
function returnPower(power: number, vertical: number, projection: number) {
  return powerForSpeed(.985 * projection * cueSpeed(power, vertical), vertical)
}

export function baulkOptions(frame: Frame, on: Ball[], attacks: Lane[]) {
  const plans: Plan[] = []
  if (frame.inHand || frame.freeBall || frame.ballOn !== RED) return plans
  const cue = frame.balls[0]
  const reds = on.filter(b => b.n === 1 && b.x > .1 * HALF_LENGTH && b.x - cue.x > .36 * HALF_LENGTH)
  if (!reds.length) return plans

  // Find the exposed edge on each side. A clear path to contact does not
  // guarantee the white can get away without glancing off another red.
  function edge(fraction: number, sign: number) {
    let best: { target: number, direction: Point, rank: number, thin: number } | undefined
    for (const b of reds) {
      // Fit to isolated end-then-side returns at a fixed baulk crossing.
      // Estimate the incoming lateral component including the contact offset.
      // Move at most half a probe spacing and keep the original cut range.
      const length = distance(cue, b)
      const approach = (sign * (b.z - cue.z) + diameter * fraction) / length
      const change = .863 * approach - .049 * (b.x - 1.1) + .123 * (sign * b.z - .12)
      const thin = clamp(fraction + clamp(change, -.03, .03), .68, .94)
      const direction = thinLine(frame.balls, cue, b, sign * thin)
      if (!direction) continue
      const cut = Math.sqrt(1 - thin ** 2)
      const travel = Math.sqrt(length ** 2 - (diameter * thin) ** 2) - diameter * cut
      const contact = offset(cue, direction, travel)
      if (railGap(contact) < -.001) continue
      const tangent = offset(direction, unit(contact, b), -cut)
      const exit = offset(contact, tangent, .2)
      const clean = clear(frame.balls, contact, exit, b.i)
      const rank = sign * b.z / (2 * HALF_WIDTH) + (clean ? .55 : 0)
      if (!best || rank > best.rank) best = { target: b.i, direction, rank, thin }
    }
    return best
  }

  const pairs: Plan[] = []
  // A shorter approach loses less on the cloth. A thin contact leaves
  // more of the incoming speed with the white. Keep each bracket on one
  // contact so its measured displacement can be used for interpolation.
  for (const [fraction, height] of [[.82, 0], [.76, .32], [.88, 0], [.68, .32], [.94, 0]]) {
    for (const sign of [-1, 1]) {
      const line = edge(fraction, sign)
      if (!line) continue
      const { target, direction, thin } = line
      const distanceToRed = distance(cue, frame.balls[target])
      const pace = .6 + .03 * (distanceToRed - 2.25) - .5 * (thin - .8) - .065 * height
      const shot = { direction, power: pace, side: 0, vertical: height, elevation: normalLift }
      shot.elevation = cueLift(frame.balls, shot)
      // Set both ends of the pace bracket in horizontal ball speed.
      const projection = Math.cos(normalLift) / Math.cos(shot.elevation)
      shot.power = returnPower(pace, height, projection)
      const plan: Plan = { target, shot, kind: 'safety', pocket: null }
      plans.push(plan)
      // The white can cross the baulk colours or rebound off the end rail
      // within a small pace window. Sample nearby speeds before interpolating.
      pairs.push({ ...plan, shot: { ...shot, power: returnPower(pace + .04, height, projection) } })
    }
  }
  // A thick cut can use draw. A thin cut can run the white around the
  // cushions. Keep the actual pocket line, including compensation for throw.
  for (const route of attacks.filter(r => r.kind === 'attack' && reds.includes(r.target)).slice(0, 2)) {
    const full = route.cut > .72
    const shot = { direction: route.direction, power: full ? .71 : .59 + .13 * route.cut,
      vertical: full ? -.58 : 0, side: 0, elevation: .035 }
    plans.splice(2, 0, { target: route.target.i, kind: 'attack', pocket: route.pocket, shot })
  }
  return [...plans, ...pairs]
}

// Only the two speeds of one edge share their direction object. Do not
// extrapolate from different contacts, fouls, or a turn back up the table.
export function returnPace(lines: Map<Point, Candidate>, c: Candidate): Plan | undefined {
  const { shot, predicted, target } = c
  if (c.kind !== 'safety' || shot.side || shot.power < .48 ||
    predicted.score !== 0 || !predicted.cue || predicted.firstHits[0] !== target) return
  const lo = lines.get(shot.direction)
  if (!lo) {
    lines.set(shot.direction, c)
    return
  }
  if (lo.target !== target || lo.shot.vertical !== shot.vertical || shot.power <= lo.shot.power) return
  const x = lo.predicted.cue!.x, y = predicted.cue.x
  if (x <= BAULK && y <= BAULK && shot.power - lo.shot.power > .035) {
    // Both shots travelled home. Probe the centre of that pace window:
    // either extreme may have kissed the end cushion or the baulk colours.
    return { target, kind: 'safety', pocket: null, shot: { ...shot, power: (shot.power + lo.shot.power) / 2 } }
  }
  const goal = BAULK - .32
  if (x < goal || x - y < .28 || y > .43) return
  const estimate = lo.shot.power + (shot.power - lo.shot.power) * (x - goal) / (x - y)
  const power = clamp(estimate, lo.shot.power, Math.min(.79, shot.power + .085))
  if (Math.min(Math.abs(power - shot.power), Math.abs(power - lo.shot.power)) < .012) return
  return { target, kind: 'safety', pocket: null, shot: { ...shot, power } }
}
