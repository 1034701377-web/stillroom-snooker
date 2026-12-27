import type { Seat } from './frame.ts'

/**
 * Session scoring is independent of the referee. A clocked event can supply
 * its own monotonic clock (server time for remote play) and expiry policy.
 */
export interface MatchFormat {
  bestOf: number
  clock?: {
    frameMs?: number
    shotMs?: number
    onExpiry: 'forfeit-frame' | 'compare-scores' | 'referee'
  }
}

export interface Match {
  format: MatchFormat
  wins: [number, number]
  breaker: Seat
  winner: Seat | null
}

export function newMatch(format: MatchFormat = { bestOf: 1 }, breaker: Seat = 0): Match {
  const { bestOf, clock } = format
  if (!Number.isInteger(bestOf) || bestOf < 1 || bestOf > 35 || bestOf % 2 === 0) {
    throw new RangeError('A match must have an odd number of frames from 1 to 35.')
  }
  if (clock && ((!clock.frameMs && !clock.shotMs) ||
    [clock.frameMs, clock.shotMs].some(t => t !== undefined && (!Number.isSafeInteger(t) || t <= 0)))) {
    throw new RangeError('Clock limits must be positive milliseconds.')
  }
  return { format, wins: [0, 0], breaker, winner: null }
}

export function finishFrame(match: Match, winner: Seat): Match {
  if (match.winner !== null) return match
  const wins: [number, number] = [...match.wins]
  wins[winner]++
  return {
    ...match, wins, breaker: match.breaker === 0 ? 1 : 0,
    winner: wins[winner] * 2 > match.format.bestOf ? winner : null
  }
}

/** Pass elapsed active times, excluding any agreed stoppages. */
export function clockStatus(format: MatchFormat, frameMs: number, shotMs: number) {
  const clock = format.clock
  const frame = clock?.frameMs === undefined ? null : Math.max(0, clock.frameMs - frameMs)
  const shot = clock?.shotMs === undefined ? null : Math.max(0, clock.shotMs - shotMs)
  const expired = frame === 0 ? 'frame' : shot === 0 ? 'shot' : null
  return { frame, shot, expired, action: expired ? clock?.onExpiry : undefined }
}
