import type { Frame } from '../game/frame.ts'
import type { Stroke } from '../game/replay.ts'

/** Re-run only the shot under appeal. Leaving the table cancels delivery,
 * including results already queued by the worker. */
export function reviewStroke(stroke: Stroke, done: (result: Frame | null) => void) {
  let active = true
  let worker: Worker | undefined
  function cancel() {
    active = false
    window.clearTimeout(timeout)
    worker?.terminate()
  }
  function finish(result: Frame | null) {
    if (!active) return
    cancel()
    done(result)
  }
  const timeout = window.setTimeout(() => finish(null), 15000)
  try {
    const { before, shot, elapsed, sim } = stroke
    worker = new Worker(new URL('./review.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<Frame>) => finish(data)
    worker.onerror = worker.onmessageerror = () => finish(null)
    worker.postMessage({ before, shot, elapsed, refereeJump: sim.jumpReview ? sim.jumpFoul : undefined })
  } catch {
    // A browser may block worker creation altogether.
    queueMicrotask(() => finish(null))
  }
  return cancel
}
