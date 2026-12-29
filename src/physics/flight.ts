import type { Ball, Point, Shot, Simulation } from '../game/types.ts'
import { bed } from './bed.ts'
import { cueSpeed, kick, strike, type Body } from './contact.ts'
import { nextHit } from './sweep.ts'

export const hz = 240
export const dt = 1 / hz

export function bodies(balls: readonly Ball[]): Body[] {
  return balls.map((b, index) => ({
    index,
    i: b.i, n: b.n, x: b.x, y: b.active ? b.y : -.15, z: b.z, r: b.r,
    active: b.active, awake: false, pocket: -1, restedAt: 0,
    vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0
  }))
}

export function emptySimulation(): Simulation {
  return {
    balls: [], frames: [], events: [], duration: 0, firstHits: [], potted: [],
    outOfBounds: [], jumpFoul: false, pushedTouching: [], cueStrikes: 0
  }
}

/**
 * Preview only the non-linear part of the first flight. Use the same half
 * kick, sphere sweep, gravity and cloth impulses as a stroke. From natural
 * roll onwards, geometry alone is sufficient, even at feather weight.
 */
export function firstFlight(balls: readonly Ball[], shot: Shot, reach: number) {
  if (!shot.power || (!shot.side && cueSpeed(shot.power) * Math.sin(shot.elevation) <= .30)) return
  const live = bodies(balls).filter(b => b.active), cue = live[0]
  if (!cue || cue.i !== 0) return
  const moving = [cue], sim = emptySimulation(), path: Point[] = []
  strike(cue, shot)
  cue.awake = true
  let direction = shot.direction, clearance = 0, travelled = 0
  const finish = (extend: boolean, object?: Body) => ({
    path, direction, end: { x: cue.x, z: cue.z }, extend,
    object: object && balls[object.index!]
  })
  // Three seconds is longer than the sliding phase at full speed.
  for (let tick = 0; tick < hz * 3; tick++) {
    kick(cue, tick ? dt : dt * .5)
    const speed = Math.hypot(cue.vx, cue.vz)
    if (speed > 1e-9) direction = { x: cue.vx / speed, z: cue.vz / speed }
    if (!cue.vy && cue.y === cue.r && cue.pocket < 0 &&
        Math.abs(cue.vx + cue.sz) + Math.abs(cue.vz - cue.sx) < 1e-10) return finish(true)
    const hit = nextHit(live, moving, dt, clearance)
    clearance = hit.gap
    const t = speed ? Math.min(hit.t, (reach - travelled) / speed) : hit.t
    cue.x += cue.vx * t
    cue.y += cue.vy * t
    cue.z += cue.vz * t
    travelled += t * speed
    if (t < hit.t) return finish(false)
    if (hit.first) return finish(false, hit.second)
    bed(cue, (tick + 1) / hz, sim, dt)
    if (!cue.active || cue.pocket >= 0 || travelled >= reach) return finish(false)
    // The subdivision affects the display mesh only, never contact timing.
    if (shot.side && tick % 6 === 5) path.push({ x: cue.x, z: cue.z })
  }
  return finish(false)
}
