import type { Ball, Point, Shot, Simulation } from '../game/types.ts'
import { bodies, dt, emptySimulation, hz, SightTrace } from './flight.ts'
import { bed, pocketSteps } from './bed.ts'
import { collide, cushion, splitHit } from './contact.ts'
import { strike } from './delivery.ts'
import { kick, type Body } from './motion.ts'
import { observe } from './stroke.ts'
import { nextHit } from './sweep.ts'

export { ballTransfer } from './contact.ts'
export { cueSpeed, initialDirection, powerForSpeed, SIDE_SPIN_GAIN, VERTICAL_SPIN_GAIN } from './delivery.ts'
export { rollingDistance, speedForDistance, SLIDE_DECEL } from './motion.ts'

export function rotationsFor(balls: readonly Ball[]) {
  const q = new Float32Array(4 * balls.length)
  for (const [i, b] of balls.entries()) {
    const x = b.qx ?? 0, y = b.qy ?? 0, z = b.qz ?? 0, w = b.qw ?? 1
    const norm = Math.hypot(x, y, z, w)
    if (norm) q.set([x / norm, y / norm, z / norm, w / norm], i * 4)
    else q[i * 4 + 3] = 1
  }
  return q
}

// Angular velocity is in world space, so delta multiplies on the left.
// Integrate each free flight separately when an impulse divides a tick.
function rotate(q: Float32Array, i: number, b: Body, seconds: number) {
  const speed = Math.hypot(b.sx, b.sy, b.sz)
  if (!speed || !seconds) return
  const angle = speed * seconds / (2 * b.r)
  const scale = Math.sin(angle) / speed, c = Math.cos(angle)
  const u = b.sx * scale, v = b.sy * scale, a = b.sz * scale
  const x = q[i], y = q[i + 1], z = q[i + 2], w = q[i + 3]
  const X = c * x + u * w + v * z - a * y
  const Y = c * y + v * w + a * x - u * z
  const Z = c * z + a * w + u * y - v * x
  const W = c * w - u * x - v * y - a * z
  const inv = 1 / Math.hypot(X, Y, Z, W)
  q[i] = X * inv
  q[i + 1] = Y * inv
  q[i + 2] = Z * inv
  q[i + 3] = W * inv
}

/** Optional observations of the white's path up to and including first contact. */
export interface CueContact extends Point { kind: 'cushion' | 'ball' }

interface TrialOptions { record?: boolean; contacts?: CueContact[] }

export function previewShot(balls: readonly Ball[], shot: Shot, reach: number) {
  const trace = new SightTrace(balls[0], reach)
  run(balls, shot, { record: false }, trace)
  return trace
}

/** Solve one stroke from a stationary layout. Rendering and AI trials use
 * identical dynamics, with recording optional to avoid trajectory allocation. */
export function simulate(balls: readonly Ball[], shot: Shot, options?: TrialOptions): Simulation {
  return run(balls, shot, options)
}

function run(balls: readonly Ball[], shot: Shot, options?: TrialOptions, trace?: SightTrace): Simulation {
  const record = options?.record !== false
  const rotation = record ? rotationsFor(balls) : undefined
  const all = bodies(balls)
  const live = all.filter(b => b.active)
  const cue = live.find(b => b.n === 0)
  const moving: Body[] = []
  const sim = emptySimulation()
  function sample(t: number) {
    if (!record || (sim.frames.length && t - sim.frames[sim.frames.length - 1].t < 1e-8)) return
    const xyz = new Float32Array(all.length * 3)
    for (let i = 0; i < all.length; i++) {
      xyz[3 * i] = all[i].x
      xyz[3 * i + 1] = all[i].y
      xyz[3 * i + 2] = all[i].z
    }
    sim.frames.push({ t, xyz, rot: rotation!.slice() })
  }
  function wake(b: Body) {
    if (b.awake) return
    b.awake = true
    moving.push(b)
  }

  sample(0)
  if (cue && shot.power >= 0 && (shot.direction.x || shot.direction.z)) {
    const tip = strike(cue, shot)
    sim.cueStrikes = 1
    const stroke = observe(cue, live, tip, sim)
    wake(cue)
    let clearance = 0
    let previousStep = 0
    const advance = (start: number, end: number, step: number) => {
      // Kicks are centred between neighbouring trajectory samples, also
      // when the solver changes resolution at a pocket.
      for (const b of moving) kick(b, (previousStep + step) * .5)
      previousStep = step
      let left = step
      while (left > 1e-12) {
        const { t, first: a, second: b, nx, nz, pocket, gap } = nextHit(live, moving, left, clearance)
        clearance = gap
        stroke.flight(t)
        for (const body of moving) {
          if (rotation) rotate(rotation, 4 * (body.index ?? body.i), body, t)
          body.x += body.vx * t
          body.y += body.vy * t
          body.z += body.vz * t
        }
        left -= t
        if (trace?.advance(cue, a, b, end - left)) return true
        if (!a) break
        const at = Math.max(start, end - left)
        if (options?.contacts && !sim.firstHits.length && (a === cue || b === cue)) {
          options.contacts.push({ kind: b ? 'ball' : 'cushion', x: cue.x, z: cue.z })
        }
        if (a === cue) stroke.contact(b)
        else if (b === cue) stroke.contact(a)
        if (b) {
          const split = splitHit(a, b, live)
          const speed = split?.speed ?? collide(a, b)
          wake(b)
          sim.events.push({ t: at, kind: 'ball', i: a.i, j: b.i, speed })
          if (split) {
            if (a === cue) stroke.contact(split.ball)
            wake(split.ball)
            sim.events.push({ t: at, kind: 'ball', i: a.i, j: split.ball.i, speed: split.otherSpeed })
          }
          if (speed > .08) sample(at)
        } else {
          const speed = cushion(a, nx, nz, pocket)
          if (speed > .001) sim.events.push({ t: at, kind: 'cushion', i: a.i, speed, pocket })
          if (speed > .08) sample(at)
        }
      }
      for (let i = moving.length - 1; i >= 0; i--) {
        const b = moving[i]
        bed(b, end, sim, step)
        if (b.pocket >= 0) clearance = 0
        if (b.active ? b.vx || b.vy || b.vz || b.sx || b.sy || b.sz || b.pocket >= 0 : b.y > -.15) continue
        b.restedAt = end
        b.awake = false
        moving.splice(i, 1)
      }
      stroke.tick(end)
      return false
    }
    for (let tick = 0; moving.length && tick < 40 * hz; tick++) {
      const end = (tick + 1) / hz
      const steps = pocketSteps(moving, dt)
      const step = dt / steps
      for (let j = 0; j < steps && moving.length; j++) {
        if (advance((tick + j / steps) / hz, (tick + (j + 1) / steps) / hz, step)) return sim
      }
      sim.duration = end
      // Keep the arc below a half-turn even on hard screws and breaks.
      if (rotation && ((tick + 1) % 4 === 0 || moving.some(b =>
        Math.hypot(b.sx, b.sy, b.sz) * (end - sim.frames.at(-1)!.t + dt) > 3 * b.r))) sample(end)
    }
  }
  sample(sim.duration)
  sim.balls = all.map(({ i, n, x, y, z, r, active }) => ({ i, n, x, y, z, r, active }))
  if (rotation) sim.balls.forEach((b, i) => {
    b.qx = rotation[i * 4]
    b.qy = rotation[i * 4 + 1]
    b.qz = rotation[i * 4 + 2]
    b.qw = rotation[i * 4 + 3]
  })
  return sim
}
