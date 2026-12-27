import type { Frame } from './frame.ts'
import type { Ball, Shot, Simulation } from './types.ts'

export interface Stroke {
  before: Frame
  shot: Shot
  sim: Simulation
  after: Frame
  elapsed: number
}

/** Positions are interpolated in simulation time, independent of GPU refresh rate. */
export class Replay {
  readonly balls: Ball[]
  private sample = 0
  private sound = 0
  constructor(readonly stroke: Stroke) {
    this.balls = stroke.before.balls.map(b => ({ ...b }))
  }

  at(time: number, impact: (i: number) => void) {
    const { frames, events } = this.stroke.sim
    while (this.sample + 1 < frames.length - 1 && frames[this.sample + 1].t <= time) this.sample++
    const a = frames[this.sample], b = frames[this.sample + 1] ?? a
    const k = a.t === b.t ? 0 : Math.min(1, Math.max(0, (time - a.t) / (b.t - a.t)))
    for (const ball of this.balls) {
      const j = 3 * ball.i
      ball.x = a.xyz[j] + (b.xyz[j] - a.xyz[j]) * k
      ball.y = a.xyz[j + 1] + (b.xyz[j + 1] - a.xyz[j + 1]) * k
      ball.z = a.xyz[j + 2] + (b.xyz[j + 2] - a.xyz[j + 2]) * k
      ball.active = ball.y > -.1 && this.stroke.before.balls[ball.i].active
    }
    while (this.sound < events.length && events[this.sound].t <= time) {
      if (time - events[this.sound].t < .22) impact(this.sound)
      this.sound++
    }
  }
}
