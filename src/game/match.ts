import type { Frame, Seat, Statistics } from './frame.ts'
import { finish, statistics, tieBreak, timeFoul } from '../rules/index.ts'

export interface DuoSeat {
  name: string
  allowRetry?: boolean
}
export interface Duo {
  seats: [DuoSeat, DuoSeat]
}

/**
 * Session scoring is independent of the referee. A clocked event can supply
 * its own monotonic clock (server time for remote play) and expiry policy.
 */
export interface MatchFormat {
  bestOf: number
  duo?: Duo
  shotClockSeconds?: number
  frameClockSeconds?: number
  clock?: {
    frameMs?: number
    shotMs?: number
    onExpiry: 'forfeit-frame' | 'compare-scores' | 'referee'
  }
}

export interface Match {
  format: MatchFormat
  wins: [number, number]
  /** Completed frames only. The live frame owns its own counters. */
  stats?: [Statistics, Statistics]
  breaker: Seat
  winner: Seat | null
}

export function validBestOf(n: number) {
  return Number.isInteger(n) && n >= 1 && n <= 35 && n % 2 === 1
}

export function newMatch(format: MatchFormat = { bestOf: 1 }, breaker: Seat = 0): Match {
  const { bestOf, clock } = format
  if (!validBestOf(bestOf)) {
    throw new RangeError('A match must have an odd number of frames from 1 to 35.')
  }
  for (const limit of [format.shotClockSeconds, format.frameClockSeconds]) {
    if (limit !== undefined && (!Number.isSafeInteger(limit * 1000) || typeof limit !== 'number' || limit <= 0))
      throw new RangeError('Clock limits must be positive seconds.')
  }
  if (clock && ((!clock.frameMs && !clock.shotMs) ||
    [clock.frameMs, clock.shotMs].some(t => t !== undefined && (!Number.isSafeInteger(t) || t <= 0)))) {
    throw new RangeError('Clock limits must be positive milliseconds.')
  }
  return { format, wins: [0, 0], breaker, winner: null, stats: [statistics(), statistics()] }
}

export function finishFrame(match: Match, winner: Seat, frameStats?: Frame['stats']): Match {
  if (match.winner !== null) return match
  const wins: [number, number] = [...match.wins]
  wins[winner]++
  const stats: Frame['stats'] = match.stats
    ? [{ ...match.stats[0] }, { ...match.stats[1] }] : [statistics(), statistics()]
  frameStats?.forEach((s, i) => {
    for (const key of Object.keys(stats[i]) as (keyof Statistics)[]) {
      stats[i][key] = key === 'highBreak' ? Math.max(stats[i][key], s[key]) : stats[i][key] + s[key]
    }
  })
  return {
    ...match, wins, stats, breaker: match.breaker === 0 ? 1 : 0,
    winner: wins[winner] * 2 > match.format.bestOf ? winner : null
  }
}

/** Pass elapsed active times, excluding any agreed stoppages. */
export function clockStatus(format: MatchFormat, frameMs: number, shotMs: number) {
  const clock = format.clock
  const frameLimit = format.frameClockSeconds === undefined ? clock?.frameMs : format.frameClockSeconds * 1000
  const shotLimit = format.shotClockSeconds === undefined ? clock?.shotMs : format.shotClockSeconds * 1000
  const frame = frameLimit === undefined ? null : Math.max(0, frameLimit - Math.max(0, frameMs))
  const shot = shotLimit === undefined ? null : Math.max(0, shotLimit - Math.max(0, shotMs))
  const expired = frame === 0 ? 'frame' : shot === 0 ? 'shot' : null
  const action = expired ? clock?.onExpiry ?? (expired === 'frame' ? 'compare-scores' : 'time-foul') : undefined
  return { frame, shot, expired, action }
}

/** Tick with elapsed active milliseconds. Reset shotMs on handover. The
 * re-spotted Black runs outside the frame limit. Referee mode is manual. */
export function applyClockTimeout(frame: Frame, format: MatchFormat, frameMs: number, shotMs: number): Frame {
  if (frame.winner !== null) return frame
  const status = clockStatus(format, frame.respottedBlack ? 0 : frameMs, shotMs)
  if (!status.expired || status.action === 'referee') return frame
  if (status.action === 'forfeit-frame') return finish(frame, frame.player === 0 ? 1 : 0, 'Time forfeit')
  if (status.action === 'compare-scores') {
    if (frame.scores[0] === frame.scores[1]) return tieBreak(frame)
    return finish(frame, frame.scores[0] > frame.scores[1] ? 0 : 1, 'Time expired')
  }
  return timeFoul(frame, format.shotClockSeconds ?? shotMs / 1000)
}
