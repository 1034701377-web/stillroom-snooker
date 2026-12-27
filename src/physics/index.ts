import type { Ball, Shot, Simulation } from '../game/types.ts'
import { bed } from './bed.ts'
import { collide, cushion, kick, splitHit, strike, type Body } from './contact.ts'
import { observe } from './stroke.ts'
import { nextHit } from './sweep.ts'

export { cueSpeed, initialDirection, powerForSpeed, rollingDistance, speedForDistance, SLIDE_DECEL, VERTICAL_SPIN_GAIN } from './contact.ts'

const hz = 240
const dt = 1 / hz

/** Solve one stroke from a stationary layout. Rendering and AI trials use
 * identical dynamics, with recording optional to avoid trajectory allocation. */
export function simulate(balls: readonly Ball[], shot: Shot, options?: { record?: boolean }): Simulation {
  const record = options?.record !== false
  const all: Body[] = balls.map(b => ({
    i: b.i, n: b.n, x: b.x, y: b.active ? b.y : -.15, z: b.z, r: b.r,
    active: b.active, awake: false, pocket: -1, restedAt: 0,
    vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0
  }))
  const live = all.filter(b => b.active)
  const cue = live.find(b => b.n === 0)
  const moving: Body[] = []
  const sim: Simulation = {
    balls: [], frames: [], events: [], duration: 0, firstHits: [], potted: [],
    outOfBounds: [], jumpFoul: false, pushedTouching: [], cueStrikes: 0
  }
  function sample(t: number) {
    if (!record || (sim.frames.length && t - sim.frames[sim.frames.length - 1].t < 1e-8)) return
    const xyz = new Float32Array(all.length * 3)
    for (let i = 0; i < all.length; i++) {
      xyz[3 * i] = all[i].x
      xyz[3 * i + 1] = all[i].y
      xyz[3 * i + 2] = all[i].z
    }
    sim.frames.push({ t, xyz })
  }
  function wake(b: Body) {
    if (b.awake) return
    b.awake = true
    moving.push(b)
  }

  sample(0)
  if (cue && shot.power > 0 && (shot.direction.x || shot.direction.z)) {
    const tip = strike(cue, shot)
    sim.cueStrikes = 1
    const stroke = observe(cue, live, tip, sim)
    wake(cue)
    let clearance = 0
    // Kicks are centred between trajectory samples. Within each interval
    // resolve time-of-impact order, including chains through the packed reds.
    for (let tick = 0; moving.length && tick < 40 * hz; tick++) {
      for (const b of moving) kick(b, tick ? dt : dt * .5)
      let left = dt
      const end = (tick + 1) / hz
      while (left > 1e-12) {
        const { t, first: a, second: b, nx, nz, gap } = nextHit(live, moving, left, clearance)
        clearance = gap
        stroke.flight(t)
        for (const body of moving) {
          body.x += body.vx * t
          body.y += body.vy * t
          body.z += body.vz * t
        }
        left -= t
        if (!a) break
        const at = Math.max(tick / hz, end - left)
        if (a === cue) stroke.contact(b)
        else if (b === cue) stroke.contact(a)
        if (b) {
          const split = splitHit(a, b, live, at)
          const speed = split?.speed ?? collide(a, b, at)
          wake(b)
          sim.events.push({ t: at, kind: 'ball', i: a.i, j: b.i, speed })
          if (split) {
            if (a === cue) stroke.contact(split.ball)
            wake(split.ball)
            sim.events.push({ t: at, kind: 'ball', i: a.i, j: split.ball.i, speed: split.otherSpeed })
          }
          if (speed > .08) sample(at)
        } else {
          const speed = cushion(a, nx, nz)
          if (speed > .001) sim.events.push({ t: at, kind: 'cushion', i: a.i, speed })
          if (speed > .08) sample(at)
        }
      }
      for (let i = moving.length - 1; i >= 0; i--) {
        const b = moving[i]
        bed(b, end, sim)
        if (b.pocket >= 0) clearance = 0
        if (b.active ? b.vx || b.vy || b.vz || b.sx || b.sz || b.pocket >= 0 : b.y > -.15) continue
        b.restedAt = end
        b.awake = false
        moving.splice(i, 1)
      }
      stroke.tick(end)
      sim.duration = end
      if ((tick + 1) % 4 === 0) sample(end)
    }
  }
  sample(sim.duration)
  sim.balls = all.map(({ i, n, x, y, z, r, active }) => ({ i, n, x, y, z, r, active }))
  return sim
}
