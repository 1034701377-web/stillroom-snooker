import type { Frame } from './frame.ts'
import type { Shot } from './types.ts'
import { simulate } from '../physics/index.ts'
import { settle } from '../rules/index.ts'

/** An appeal starts with the pre-shot position, never with the live verdict. */
self.onmessage = ({ data }: MessageEvent<{ before: Frame; shot: Shot; elapsed: number }>) => {
  const sim = simulate(data.before.balls, data.shot, { record: false })
  self.postMessage(settle(data.before, data.shot, sim, data.elapsed))
}
