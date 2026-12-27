import type { Ball } from './types.ts'

export type Seat = 0 | 1
export type Response = 'play-on' | 'play-again' | 'replace' | 'call-miss' | 'no-miss'
  | 'award-free' | 'no-free' | 'take' | 'pass'
export interface Statistics {
  shots: number
  seconds: number
  pots: number
  attempts: number
  longPots: number
  longAttempts: number
  highBreak: number
  fifties: number
  centuries: number
  foulPoints: number
}
export interface Outcome {
  actor: Seat
  /** Positive for points scored, negative for points conceded. */
  score: number
  foulCode: number
  reasons: string[]
  miss: boolean
  /** A miss from a position allowing central contact can start a warning sequence. */
  fullBall: boolean
  /** A pending free-ball ruling changes the points available to the incoming player. */
  pendingMiss?: 'full' | 'thin' | 'review'
}
/** Transferable JSON. A replacement position must never refer to a previous decision. */
export interface Frame {
  balls: Ball[]
  /** Shared draw seed for a reproducible re-spotted Black toss. */
  seed: number
  player: Seat
  scores: [number, number]
  stats: [Statistics, Statistics]
  /** Bit mask: Red = 2, any colour = 252, clearance = 1 << value, finished = 0. */
  ballOn: number
  breakPoints: number
  inHand: boolean
  freeBall: boolean
  freeBallDeclined: boolean
  /** Stable ball index, unlike nominatedColour (a value from 2 through 7). */
  freeBallNominee: number | null
  nominatedColour: number | null
  /** Same-position, full-ball misses carried over by an actual replacement. */
  misses: number
  respottedBlack: boolean
  winner: Seat | null
  endReason: string | null
  last: Outcome | null
  actions: Response[]
  /** One level only. Captures the position for a possible replacement. */
  previous?: Frame
}
export interface Inspection {
  remaining: number
  touching: number[]
  inferredColour: number | null
  canConcede: boolean
  /** True if a manual nomination is needed before committing this shot. */
  needsColour: boolean
  snookersRequired: boolean
}
