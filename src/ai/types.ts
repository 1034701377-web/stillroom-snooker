import type { Frame, Response } from '../game/frame.ts'
import type { Point, Shot } from '../game/types.ts'
import type { PlayerProfile } from './profile.ts'

export type Difficulty = 'easy' | 'matched' | 'challenge'
export type Intent = 'attack' | 'plant' | 'double' | 'develop' | 'break' | 'safety' | 'escape'

export interface TurnRequest {
  frame: Frame
  difficulty: Difficulty
  profile?: PlayerProfile
  /** Seed controls the delivery error. For repeatable searches use a fixed trial cap too. */
  seed?: number
  budgetMs?: number
  maxTrials?: number
}

export interface Setup {
  placement?: Point
  /** Stable rack indices. An absent freeBall declines an outstanding nomination. */
  nomination?: number
  freeBall?: number
}

export interface Plan extends Setup {
  shot: Shot
  target: number
  /** Index into POCKETS. Uncalled safety and escape shots have no pocket. */
  pocket: number | null
  kind: Intent
}

export interface Candidate extends Plan {
  /** Nominal one-stroke simulation, before the player's delivery uncertainty. */
  predicted: {
    score: number
    foulCode: number
    potted: number[]
    firstHits: number[]
    cue: Point | null
    nextTarget: number | null
    hidden: boolean
  }
  /** Utility of the sampled outcomes, not a probability. */
  value: number
  trials: number
}

export interface TurnDecision extends Setup {
  choice?: Response | 'concede'
  /** The actual stroke including a single independent draw of execution error. */
  shot?: Shot
  kind: Intent | 'decision'
  shortlist: Candidate[]
  trials: number
  elapsedMs: number
}
