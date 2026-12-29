// Frame transitions adapted from PCOL Snooker Enhancements, including its
// house rules for early finishes and replacement sequences. No DOM or game
// hooks: every decision returns a serialisable state for play, retries and AI.
import type { Frame, Inspection, Response, Seat, Statistics } from '../game/frame.ts'
import { rack } from '../game/table.ts'
import type { Point, Shot, Simulation } from '../game/types.ts'
import { initialDirection } from '../physics/delivery.ts'
import {
  COLOURS, RED, freeBallAfterFoul, inferColour, legalD, putInHand, respot, touching, visibility
} from './geometry.ts'
import { adjudicate, FOUL, record } from './stroke.ts'

export { COLOURS, RED } from './geometry.ts'
export { directAttack, FOUL, targets } from './stroke.ts'
export type { Attack } from './stroke.ts'

const BLACK = 1 << 7
const other = (player: Seat): Seat => player === 0 ? 1 : 0
const difference = (f: Frame) => Math.abs(f.scores[0] - f.scores[1])
const leader = (f: Frame): Seat => f.scores[0] > f.scores[1] ? 0 : 1
const resetChoice = {
  nominatedColour: null, freeBall: false, freeBallNominee: null, freeBallDeclined: false
}

export function statistics(): Statistics {
  return {
    shots: 0, seconds: 0, pots: 0, attempts: 0, longPots: 0, longAttempts: 0,
    highBreak: 0, fifties: 0, centuries: 0, foulPoints: 0
  }
}

export function newFrame(breaker: Seat = 0, seed = Math.floor(Math.random() * 2 ** 32)): Frame {
  return {
    balls: rack(), seed, player: breaker, scores: [0, 0], stats: [statistics(), statistics()],
    ballOn: RED, breakPoints: 0, inHand: true, ...resetChoice, misses: 0, respottedBlack: false,
    winner: null, endReason: null, last: null, actions: []
  }
}

export function remainingPoints(frame: Frame): number {
  const { balls, ballOn } = frame
  if (!ballOn) return 0
  let reds = 0, colours = 0
  for (const b of balls) {
    if (!b.active) continue
    if (b.n === 1) reds++
    else colours += b.n
  }
  let maximum = reds || ballOn === COLOURS ? reds * 8 + 27 + (ballOn === COLOURS ? 7 : 0) : colours
  if (frame.freeBall && !frame.freeBallDeclined)
    maximum += ballOn === RED ? 8 : ballOn === COLOURS ? 7 : Math.log2(ballOn)
  return maximum
}

export function inspect(frame: Frame, direction?: Point): Inspection {
  const remaining = remainingPoints(frame)
  const active = frame.winner === null && !!frame.ballOn
  const snookersRequired = active && frame.scores[other(frame.player)] - frame.scores[frame.player] > remaining
  const choosing = frame.ballOn === COLOURS && !frame.nominatedColour
  const inferredColour = choosing ? inferColour(frame.balls, direction) : null
  return {
    remaining, touching: active ? touching(frame.balls) : [], inferredColour,
    needsColour: choosing && !inferredColour,
    canConcede: snookersRequired && !frame.actions.includes('award-free') &&
      frame.last?.actor !== frame.player && frame.breakPoints === 0,
    snookersRequired
  }
}

export function canPlaceCue(frame: Frame, position: Point): boolean {
  return frame.inHand && frame.winner === null && !frame.actions.includes('take') && legalD(frame.balls, position)
}

/** Keep the hand alive for further adjustments right up to the stroke. */
export function placeCue(frame: Frame, position: Point): Frame {
  if (!canPlaceCue(frame, position)) return frame
  const balls = frame.balls.slice()
  balls[0] = { ...balls[0], x: position.x, z: position.z, y: balls[0].r, active: true }
  return { ...frame, balls }
}

/** Both choices take a stable rack index. Null means auto-detect a colour
 * or explicitly decline the offered free ball. */
export function nominate(frame: Frame, ballIndex: number | null): Frame {
  const b = ballIndex === null ? null : frame.balls[ballIndex]
  if (ballIndex !== null && (!b?.active || !b.n)) return frame
  if (frame.freeBall) {
    if (b && frame.ballOn & (1 << b.n)) return frame
    return { ...frame, freeBallNominee: ballIndex, freeBallDeclined: ballIndex === null }
  }
  if (frame.ballOn !== COLOURS || b?.n === 1) return frame
  return { ...frame, nominatedColour: b?.n ?? null }
}

export function validateShot(frame: Frame, shot: Shot): string | null {
  if (frame.winner !== null || !frame.ballOn) return 'Frame complete'
  if (frame.actions.length) return 'Choose how to continue'
  if (!frame.balls[0].active || (frame.inHand && !legalD(frame.balls, frame.balls[0])))
    return 'Place the cue ball inside the D'
  const d = Math.hypot(shot.direction.x, shot.direction.z)
  if (!Number.isFinite(d) || d < 1e-9) return 'Choose a direction'
  if (!(Number.isFinite(shot.power) && shot.power >= 0 && shot.power <= 1)) return 'Set shot power'
  if (!(Math.abs(shot.side) <= 1 && Math.abs(shot.vertical) <= 1 &&
        shot.elevation >= 0 && shot.elevation < Math.PI / 2)) return 'Check spin and elevation'
  if (frame.freeBall && !frame.freeBallDeclined && frame.freeBallNominee === null)
    return 'Nominate a free ball or play the ball on'
  if (frame.ballOn === COLOURS && !frame.nominatedColour && !inferColour(frame.balls, initialDirection(shot)))
    return 'Nominate a colour'
  return null
}

export function finish(frame: Frame, winner: Seat, endReason: string): Frame {
  const { previous, ...state } = frame
  return { ...state, ...resetChoice, winner, endReason, ballOn: 0, inHand: false, misses: 0, actions: [] }
}

/** The clocked format uses the existing Black toss for a level finish. */
export function tieBreak(frame: Frame): Frame {
  const { previous, ...state } = frame
  const balls = frame.balls.map(b => ({ ...b, active: !b.n || b.n === 7 }))
  putInHand(balls)
  respot(balls, [balls.find(b => b.n === 7)!.i])
  return { ...state, balls, ...resetChoice, player: (frame.seed & 1) as Seat, breakPoints: 0,
    ballOn: BLACK, inHand: true, misses: 0, respottedBlack: true, actions: ['take', 'pass'] }
}

/** A time foul consumes a visit but no stroke or pot attempt. */
export function timeFoul(frame: Frame, seconds: number): Frame {
  if (frame.winner !== null || frame.actions.length || !frame.ballOn) return frame
  const actor = frame.player, incoming = other(actor)
  const on = frame.ballOn === COLOURS ? frame.nominatedColour ?? 0 : Math.log2(frame.ballOn)
  const penalty = Math.max(5, on)
  const scores: Frame['scores'] = [...frame.scores]
  scores[incoming] += penalty
  const stats: Frame['stats'] = [...frame.stats]
  stats[actor] = { ...stats[actor], seconds: stats[actor].seconds + seconds,
    foulPoints: stats[actor].foulPoints + penalty }
  const ballOn = frame.ballOn === COLOURS
    ? frame.balls.some(b => b.active && b.n === 1) ? RED : 1 << 2
    : frame.ballOn
  const { previous, ...state } = frame
  const after: Frame = { ...state, ...resetChoice, player: incoming, scores, stats, ballOn,
    breakPoints: 0, misses: 0, actions: [], last: { actor, score: -penalty, foulCode: FOUL.TIMEOUT,
      reasons: ['Shot clock expired'], miss: false, fullBall: false } }
  if (ballOn === BLACK) return scores[0] === scores[1] && !frame.respottedBlack
    ? tieBreak(after) : finish(after, leader(after), 'Shot clock expired')
  return earlyFinish(after)
}

export function concede(frame: Frame): Frame {
  return inspect(frame).canConcede ? finish(frame, other(frame.player), 'Concession') : frame
}

function earlyFinish(frame: Frame): Frame {
  const ahead = leader(frame)
  if (frame.ballOn === BLACK)
    return difference(frame) >= 8 && frame.player !== ahead
      ? finish(frame, ahead, 'Eight ahead on final Black') : frame
  if (frame.player === ahead && frame.breakPoints > 0) return frame
  return difference(frame) - remainingPoints(frame) >= 17
    ? finish(frame, ahead, 'Snookers beyond reach') : frame
}

type Miss = 'full' | 'thin' | 'review' | null

function offerFoul(frame: Frame, miss: Miss): Frame {
  const { pendingMiss, ...last } = frame.last!
  const actions: Response[] = ['play-on', 'play-again']
  last.miss = miss === 'full' || miss === 'thin'
  last.fullBall = miss === 'full'
  if (last.miss) actions.push('replace')
  if (miss === 'review') actions.push('call-miss', 'no-miss')
  return { ...frame, actions, last }
}

/** Settle a simulation exactly once. Neither the input frame nor the replay
 * evidence is modified, including when colours have to be returned. */
export function settle(frame: Frame, shot: Shot, sim: Simulation, elapsedSeconds = 0,
  format: 'match' | 'practice' = 'match'): Frame {
  if (validateShot(frame, shot)) return frame
  const actor = frame.player, incoming = other(actor)
  const solo = format === 'practice'
  const on = frame.ballOn === COLOURS
    ? frame.nominatedColour ?? inferColour(frame.balls, initialDirection(shot))!
    : Math.log2(frame.ballOn)
  const { result, balls, next, respots, contacted } = adjudicate(frame, sim, on)
  const { score } = result
  const scores: [number, number] = [...frame.scores]
  if (score >= 0) scores[actor] += score
  else if (!solo) scores[incoming] -= score
  const stats: [Statistics, Statistics] = [...frame.stats]
  stats[actor] = record(frame, shot, sim, score, elapsedSeconds)
  const after: Frame = {
    ...frame, balls, scores, stats, ...resetChoice,
    player: score > 0 || solo ? actor : incoming, breakPoints: score > 0 ? frame.breakPoints + score : 0,
    ballOn: next, inHand: !balls[0].active, misses: 0, actions: [], last: result
  }
  delete after.previous
  if (frame.ballOn === BLACK && score !== 0) {
    if (solo) return finish(after, actor, 'Final Black')
    if (scores[0] !== scores[1] || frame.respottedBlack)
      return finish(after, leader(after), frame.respottedBlack ? 'Re-spotted Black' : 'Final Black')
    return tieBreak(after)
  }
  respot(balls, respots)
  if (after.inHand) putInHand(balls)
  // A practice visit ends on a miss or foul, but the same player takes
  // the next shot. No opponent can claim a free ball, replacement or frame.
  if (solo) return after
  if (score >= 0) return earlyFinish(after)

  const free = freeBallAfterFoul(balls, next, after.inHand)
  after.freeBall = free === true
  // A legal contact followed by another offence ends a replay chain.
  // Once established, a restored full-ball sequence survives score changes.
  let miss: Miss = null
  if (!contacted) {
    if (frame.misses >= 2) {
      result.miss = result.fullBall = true
      return finish(after, incoming, 'Three consecutive misses')
    }
    if (frame.misses === 1) miss = 'full'
    else if (difference(frame) <= remainingPoints(frame)) {
      const normal = difference(after) <= remainingPoints(after)
      if (normal || (free === null && difference(after) <= remainingPoints({ ...after, freeBall: true })))
        miss = visibility(frame.balls, frame.ballOn, frame.freeBallNominee)
    }
  }
  // Keep a single pre-stroke layout. Penalty points and stats always survive
  // replacement, so a replacement must never restore the whole old frame.
  const { previous, ...before } = frame
  after.previous = before
  if (free === null) {
    if (miss) result.pendingMiss = miss
    after.actions = ['award-free', 'no-free']
    return after
  }
  return offerFoul(after, miss)
}

export function respond(frame: Frame, action: Response): Frame {
  if (!frame.actions.includes(action)) return frame
  const { previous, ...state } = frame
  if (action === 'take' || action === 'pass')
    return { ...state, actions: [], player: action === 'take' ? frame.player : other(frame.player) }
  if (action === 'award-free' || action === 'no-free') {
    const resolved = { ...frame, freeBall: action === 'award-free' }
    const eligible = previous?.misses || difference(resolved) <= remainingPoints(resolved)
    return offerFoul(resolved, eligible ? frame.last?.pendingMiss ?? null : null)
  }
  // A referee declining the miss leaves the incoming player both normal
  // foul options, with the penalty and any free ball already settled.
  if (action === 'no-miss') return offerFoul(frame, null)
  if (action === 'play-on') return earlyFinish({ ...state, actions: [] })
  if (!previous) return frame
  const replay: Frame = {
    ...state, ...resetChoice, player: previous.player, actions: [], breakPoints: 0
  }
  if (action === 'replace' || action === 'call-miss') {
    replay.balls = previous.balls.map(b => ({ ...b }))
    replay.ballOn = previous.ballOn
    replay.inHand = false
    replay.last = { ...frame.last!, miss: true }
    if (replay.last.fullBall) replay.misses = previous.misses + 1
  } else if (action === 'play-again' && frame.inHand) {
    // A D placement made while considering a takeover belongs to the other player.
    replay.balls = frame.balls.map(b => ({ ...b }))
    putInHand(replay.balls)
  }
  return replay.misses || replay.player === leader(replay) ? replay : earlyFinish(replay)
}
