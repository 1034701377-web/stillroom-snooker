// Scoring, foul flags and direct-attack statistics adapted from
// PCOL Snooker Enhancements (rules-core.js, shot-intent.js and frame-result.js).
import type { Frame, Outcome, Statistics } from '../game/frame.ts'
import { HALF_LENGTH, HALF_WIDTH, POCKETS } from '../game/table.ts'
import type { Ball, Point, Shot, Simulation } from '../game/types.ts'
import { initialDirection } from '../physics/delivery.ts'
import { COLOURS, RED, snooker, touching } from './geometry.ts'

export const FOUL = {
  MISS: 1, FIRST_HIT: 2, POTTING: 4, CUE_POTTED: 8, OFF_TABLE: 16,
  JUMP: 32, FREE_BALL_SNOOKER: 64, PUSH: 128, DOUBLE_HIT: 256, TIMEOUT: 512
} as const

export function targets(frame: Frame): Ball[] {
  const { balls, ballOn, freeBallNominee, nominatedColour } = frame
  if (!ballOn) return []
  return balls.filter(b => {
    if (!b.active || !b.n) return false
    if (freeBallNominee !== null) return b.i === freeBallNominee
    if (ballOn === COLOURS && nominatedColour !== null) return b.n === nominatedColour
    return !!(ballOn & (1 << b.n))
  })
}

/** Use the actual first contacts identified by physics, including simultaneous
 * contacts. The declared colour is fixed before the stroke is evaluated. */
export function adjudicate(frame: Frame, sim: Simulation, on: number) {
  const { ballOn, freeBallNominee: nominee } = frame
  const removed = new Set([...sim.potted, ...sim.outOfBounds])
  const balls = sim.balls.map(b => ({ ...b, active: b.active && !removed.has(b.i) }))
  const first = [...new Set(sim.firstHits)]
  const pots = [...new Set(sim.potted)]
  const touched = touching(frame.balls)
  const actual = (i: number) => nominee !== null ? i === nominee : balls[i].n === on
  const allowed = (i: number) => i === nominee || balls[i].n === on
  const value = (i: number) => i === nominee ? on : balls[i].n
  const contacted = touched.some(actual) || first.some(actual)
  const result: Outcome = {
    actor: frame.player, score: 0, foulCode: 0, reasons: [], miss: false, fullBall: false
  }
  function foul(code: number, reason: string, involved = 0) {
    if (!(result.foulCode & code)) result.reasons.push(reason)
    result.foulCode |= code
    result.score = Math.min(result.score, -4, -on, -involved)
  }

  if (!touched.some(actual)) {
    if (!first.length) foul(FOUL.MISS, 'No contact')
    else if (!contacted || !first.every(allowed))
      foul(FOUL.FIRST_HIT, 'Wrong ball first', Math.max(...first.map(value)))
  }
  for (const i of sim.pushedTouching)
    if (touched.includes(i)) foul(FOUL.PUSH, 'Push stroke', value(i))
  if (sim.cueStrikes > 1) foul(FOUL.DOUBLE_HIT, 'Double hit')
  for (const i of pots) {
    if (i === 0) foul(FOUL.CUE_POTTED, 'In-off')
    else if (!allowed(i)) foul(FOUL.POTTING, 'Wrong ball potted', value(i))
  }
  for (const i of sim.outOfBounds) foul(FOUL.OFF_TABLE, 'Ball off table', value(i))
  if (sim.jumpFoul) foul(FOUL.JUMP, 'Jump foul')

  if (!result.foulCode) {
    // A free red and real reds each score. A free colour and the actual
    // colour on score once together when clearing the colours.
    result.score = on === 1 ? pots.length : pots.length ? on : 0
    if (!result.score && nominee !== null) {
      const live = balls.filter(b => b.active && b.n)
      const twoColours = live.length === 2 && live.every(b => b.n > 1) && live.some(b => b.n === 7)
      if (!twoColours && snooker(balls, 1 << on).effective.includes(nominee))
        foul(FOUL.FREE_BALL_SNOOKER, 'Snookered behind free ball')
    }
  }

  let next = ballOn
  if (ballOn === RED && result.score > 0) next = COLOURS
  else if (ballOn === RED || ballOn === COLOURS) next = balls.some(b => b.n === 1 && b.active) ? RED : 1 << 2
  else if (result.score > 0 && pots.some(i => balls[i].n === on)) next = on === 7 ? 0 : 1 << (on + 1)
  const respots = [...removed].filter(i => balls[i].n > 1 &&
    (result.foulCode || ballOn === RED || ballOn === COLOURS || i === nominee))
  return { result, balls, next, respots, contacted }
}

export interface Attack {
  targetIndex: number
  pocketIndex: number
  direction: Point
  cut: number
  error: number
  travel: number
  long: boolean
}

/** Outcome-blind read of a direct pot attempt. Avoid crediting or penalising
 * safeties, escapes and ambiguous routes as if they were shots at a pocket. */
export function directAttack(frame: Frame, shot: Shot): Attack | null {
  if (shot.power < .16 || Math.abs(shot.side) > .45 || Math.abs(Math.sin(shot.elevation)) > .20) return null
  const cue = frame.balls[0]
  const { x: dx, z: dz } = initialDirection(shot)
  const aimLength = Math.hypot(dx, dz)
  if (!aimLength) return null
  function clear(a: Ball, b: Point, target: Ball) {
    const x = b.x - a.x, z = b.z - a.z, length2 = x * x + z * z
    for (const ball of frame.balls) {
      if (!ball.active || !ball.n || ball.i === target.i) continue
      const bx = ball.x - a.x, bz = ball.z - a.z
      const t = Math.max(0, Math.min(1, (bx * x + bz * z) / length2))
      if ((bx - x * t) ** 2 + (bz - z * t) ** 2 < (ball.r + a.r - 1e-5) ** 2) return false
    }
    return true
  }
  let best: Attack | null = null, second = Infinity
  for (const target of targets(frame)) {
    const radius = cue.r + target.r
    const x = target.x - cue.x, z = target.z - cue.z
    // For a forward cut the contact point is closer than the target. Its
    // aiming cone adds at most .65 diameters to the lateral contact range.
    if (Math.abs(x * dz - z * dx) > 1.65 * radius * aimLength) continue
    const distance = Math.hypot(x, z)
    const cone = Math.min(.08, Math.atan2(.65 * radius, Math.max(.01, distance)))
    for (let i = 0; i < POCKETS.length; i++) {
      const pocket = POCKETS[i]
      const d = Math.hypot(pocket.x - target.x, pocket.z - target.z)
      if (d < 1e-6) continue
      const tx = (pocket.x - target.x) / d, tz = (pocket.z - target.z) / d
      const ghost = { x: target.x - tx * radius, z: target.z - tz * radius }
      const gx = ghost.x - cue.x, gz = ghost.z - cue.z, g = Math.hypot(gx, gz)
      if (g < 1e-6) continue
      const cut = (gx * tx + gz * tz) / g
      if (cut < .15) continue
      const error = Math.abs(Math.atan2(dx * gz - dz * gx, dx * gx + dz * gz))
      if (error >= cone || !clear(cue, ghost, target) || !clear(target, pocket, target)) continue
      if (!best || error < best.error) {
        second = best?.error ?? Infinity
        const travel = d + g
        best = { targetIndex: target.i, pocketIndex: i, cut, error, travel,
          direction: { x: gx / g, z: gz / g }, long: travel > Math.hypot(HALF_LENGTH, HALF_WIDTH) }
      } else second = Math.min(second, error)
    }
  }
  return best && second < best.error * 1.8 + .003 ? null : best
}

export function record(frame: Frame, shot: Shot, sim: Simulation, score: number, seconds: number): Statistics {
  const stats = { ...frame.stats[frame.player] }
  stats.shots++
  if (Number.isFinite(seconds) && seconds > 0) stats.seconds += seconds
  if (score < 0) stats.foulPoints -= score
  if (score > 0) {
    const after = frame.breakPoints + score
    stats.highBreak = Math.max(stats.highBreak, after)
    if (frame.breakPoints < 50 && after >= 50) stats.fifties++
    if (frame.breakPoints < 100 && after >= 100) { stats.fifties--; stats.centuries++ }
  }
  const attack = directAttack(frame, shot)
  if (attack) {
    const success = score > 0 && sim.potted.includes(attack.targetIndex)
    stats.attempts++
    if (success) stats.pots++
    if (attack.long) {
      stats.longAttempts++
      if (success) stats.longPots++
    }
  }
  return stats
}
