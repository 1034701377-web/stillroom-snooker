import { rotationsFor } from '../physics/index.ts'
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
  readonly rotations: Float32Array
  private sample = 0
  private sound = 0
  constructor(readonly stroke: Stroke) {
    this.rotations = stroke.sim.frames[0]?.rot?.slice() ?? rotationsFor(stroke.before.balls)
    this.balls = stroke.before.balls.map(b => ({ ...b }))
  }

  at(time: number, impact: (i: number) => void) {
    const { frames, events } = this.stroke.sim
    if (!frames.length) return
    while (this.sample && frames[this.sample].t > time) this.sample--
    while (this.sample + 1 < frames.length - 1 && frames[this.sample + 1].t <= time) this.sample++
    const a = frames[this.sample], b = frames[this.sample + 1] ?? a
    const k = a.t === b.t ? 0 : Math.min(1, Math.max(0, (time - a.t) / (b.t - a.t)))
    for (let i = 0; i < this.balls.length; i++) {
      const ball = this.balls[i]
      const j = 3 * i
      const u = a.rot, v = b.rot ?? u
      if (u && v) {
        const q = this.rotations, r = 4 * i
        let dot = 0
        for (let n = r; n < r + 4; n++) dot += u[n] * v[n]
        // q and -q represent the same orientation. Follow the shorter arc.
        const weight = dot < 0 ? -k : k
        for (let n = r; n < r + 4; n++) q[n] = (1 - k) * u[n] + weight * v[n]
        const norm = Math.hypot(q[r], q[r + 1], q[r + 2], q[r + 3])
        for (let n = r; n < r + 4; n++) q[n] /= norm
      }
      ball.x = a.xyz[j] + (b.xyz[j] - a.xyz[j]) * k
      ball.y = a.xyz[j + 1] + (b.xyz[j + 1] - a.xyz[j + 1]) * k
      ball.z = a.xyz[j + 2] + (b.xyz[j + 2] - a.xyz[j + 2]) * k
      ball.active = ball.y > -.1 && this.stroke.before.balls[i].active
    }
    while (this.sound < events.length && events[this.sound].t <= time) {
      if (time - events[this.sound].t < .22) impact(this.sound)
      this.sound++
    }
  }
}
