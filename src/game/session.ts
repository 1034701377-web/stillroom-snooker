import { simulate } from '../physics/index.ts'
import { settle, targets } from '../rules/index.ts'
import { firstAim } from './aim.ts'
import type { Frame } from './frame.ts'
import type { Duo, Match, MatchFormat } from './match.ts'
import { freeResult, type PracticeSetup } from './practice.ts'
import type { Stroke } from './replay.ts'
import type { Shot } from './types.ts'

export type Mode = 'single' | 'duo' | 'practice' | 'free' | 'online'

export function isPractice(mode: Mode | null) {
  return mode === 'practice' || mode === 'free'
}

export function localFormat(mode: Exclude<Mode, 'online'>, options: { bestOf: number, clock: number }, duo?: Duo) {
  if (isPractice(mode)) return { bestOf: 1 }
  const format: MatchFormat = { bestOf: options.bestOf }
  if (options.clock === 600) format.frameClockSeconds = options.clock
  else if (options.clock) format.shotClockSeconds = options.clock
  if (mode === 'duo') format.duo = duo
  return format
}

export function retryAllowed(mode: Mode | null, match: Match, before: Frame) {
  return isPractice(mode) || (mode === 'duo' && !!match.format.duo?.seats[before.player].allowRetry)
}

/** The camera can remain on the last pot even when a drill has no next target. */
export function openingShot(mode: Mode | null, frame: Frame, last: Stroke | null, drill?: PracticeSetup): Shot {
  if (mode === 'free' && frame.balls === drill?.balls && drill.opening) return { ...drill.opening }
  const on = mode === 'free' ? frame.balls : targets(frame)
  const direction = mode === 'free' && last?.after === frame && !on.some(b => b.i && b.active)
    ? last.shot.direction : firstAim(frame.balls, on, !frame.last && mode !== 'free')
  return { direction, power: .5, side: 0, vertical: 0, elevation: .035 }
}

// Only the current stroke can be retried. Preserve its exact match, active
// time and requested lift together, including a stroke that finishes a frame.
export interface PlayedStroke extends Stroke {
  restore?: { match: Match, frameMs: number, lift: number }
}

export function playShot(mode: Mode, before: Frame, shot: Shot, elapsed: number, restore: NonNullable<PlayedStroke['restore']>): PlayedStroke {
  const sim = simulate(before.balls, shot)
  const after = mode === 'free' ? { ...before, balls: freeResult(sim) }
    : settle(before, shot, sim, elapsed, mode === 'practice' ? 'practice' : 'match')
  return { before, shot, sim, after, elapsed, restore }
}

/** A remote shot comes with its agreed result. Only reconstruct the motion. */
export function receiveShot(before: Frame, shot: Shot, after: Frame): PlayedStroke {
  return { before, shot, sim: simulate(before.balls, shot), after, elapsed: 0 }
}

export function ruleOnJump(stroke: PlayedStroke, foul: boolean, practice: boolean): PlayedStroke {
  const { before, shot, elapsed } = stroke
  const sim = { ...stroke.sim, jumpFoul: foul }
  const after = settle(before, shot, sim, elapsed, practice ? 'practice' : 'match')
  return { ...stroke, sim, after }
}
