import type { Frame } from './frame.ts'
import { applyClockTimeout, clockStatus, type MatchFormat } from './match.ts'

export interface ClockReading {
  remaining: number | null
  frameClock: boolean
  wakeAfter?: number
  expired?: Frame
}

/** Active decision time, driven by the caller's monotonic milliseconds.
 * Rendering, tab timers and pauses cannot decide the winner. The caller
 * also samples this clock synchronously before accepting a shot. */
export class DecisionClock {
  private runningSince: number | null = null
  private shotRunning = false
  private frameTime = 0
  private shotTime = 0

  get frameMs() { return this.frameTime }
  get shotSeconds() { return this.shotTime / 1000 }

  reset(frameMs = 0, shotMs = 0) {
    this.runningSince = null
    this.frameTime = frameMs
    this.shotTime = shotMs
  }

  pause(now: number) {
    if (this.runningSince === null) return
    const elapsed = Math.max(0, now - this.runningSince)
    this.frameTime += elapsed
    if (this.shotRunning) this.shotTime += elapsed
    this.runningSince = null
  }

  read(now: number, frame: Frame, format: MatchFormat, paused: boolean): ClockReading {
    this.pause(now)
    const status = clockStatus(format, frame.respottedBlack ? 0 : this.frameTime, this.shotTime)
    const frameLeft = frame.respottedBlack ? null : status.frame
    const deciding = frame.actions.length > 0 && status.shot !== null
    const frameClock = frameLeft !== null && (deciding || status.shot === null || frameLeft <= status.shot)
    const remaining = frameClock ? frameLeft : status.shot
    const result: ClockReading = { remaining, frameClock }
    if (paused || frame.winner !== null || (deciding && frameLeft === null)) return result
    if (remaining === 0) {
      const next = applyClockTimeout(frame, format, this.frameTime, this.shotTime)
      if (next !== frame) result.expired = next
      return result
    }
    this.runningSince = now
    this.shotRunning = !deciding
    if (remaining !== null) result.wakeAfter = remaining % 1000 || 1000
    return result
  }
}
