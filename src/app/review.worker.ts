import type { Frame } from '../game/frame.ts'
import type { Shot } from '../game/types.ts'
import { simulate } from '../physics/index.ts'
import { settle } from '../rules/index.ts'

/** Replay the physical evidence independently. A boundary the solver cannot
 * resolve still belongs to the referee who watched the original shot. */
self.onmessage = ({ data }: MessageEvent<{ before: Frame; shot: Shot; elapsed: number; refereeJump?: boolean }>) => {
  const sim = simulate(data.before.balls, data.shot, { record: false })
  if (sim.jumpReview && data.refereeJump !== undefined) sim.jumpFoul = data.refereeJump
  self.postMessage(settle(data.before, data.shot, sim, data.elapsed))
}
