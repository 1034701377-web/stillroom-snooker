import type { Ball, Point, Simulation } from '../game/types.ts'
import type { Body } from './contact.ts'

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

export interface FlightPoint extends Point { at: number }

/** The white may travel up to reach metres, but we never wait for a whole
 * shot while the player is aiming. Keep this clock in seconds so rendering
 * FPS and the number of physics substeps do not change the guide. */
export const previewSeconds = 1.15

class Track {
  readonly points: FlightPoint[]
  private x: number
  private z: number
  distance = 0

  constructor(start: Point) {
    this.x = start.x
    this.z = start.z
    this.points = [{ x: this.x, z: this.z, at: 0 }]
  }

  append(p: Point, limit: number, sample: boolean) {
    const dx = p.x - this.x, dz = p.z - this.z
    const gap = Math.sqrt(dx * dx + dz * dz)
    const last = this.points[this.points.length - 1]
    if (gap && this.distance < limit) {
      const weight = Math.min(1, (limit - this.distance) / gap)
      this.x += dx * weight
      this.z += dz * weight
      this.distance = Math.min(this.distance + gap, limit)
    }
    const full = this.distance >= limit
    if ((full || sample) && this.distance > last.at + 1e-8) {
      // Merge collinear samples; retain smooth curves without a vertex per tick.
      const a = this.points[this.points.length - 2]
      if (a) {
        const ux = this.x - a.x, uz = this.z - a.z
        const cross = ux * (last.z - a.z) - uz * (last.x - a.x)
        if (ux * (this.x - last.x) + uz * (this.z - last.z) > 0 && cross * cross < 1e-14 * (ux * ux + uz * uz)) {
          last.x = this.x
          last.z = this.z
          last.at = this.distance
          return full
        }
      }
      this.points.push({ x: this.x, z: this.z, at: this.distance })
    }
    return full
  }
}

/** A read-only observer of the actual solver. It works on trial bodies,
 * never the caller's balls, and stops at the white's second obstruction.
 * No replay frames, rotations or complete rack rollout are needed. */
export class SightTrace {
  readonly incoming: Track
  outgoing?: Track
  index?: number
  cut = 0
  objectDirection?: Point
  objectSpeed = 0
  whiteSpeed = 0
  private object?: Body
  private nextSample = 0

  constructor(white: Point, private readonly reach: number) {
    this.incoming = new Track(white)
  }

  advance(cue: Body, first: Body | undefined, second: Body | undefined, now: number) {
    const expired = now >= previewSeconds - 1e-10
    const contact = first === cue || second === cue
    const sample = now >= this.nextSample || contact || expired
    if (sample) this.nextSample = now + 1 / 60 - 1e-10
    if (!this.outgoing) {
      if (this.incoming.append(cue, this.reach, sample) || expired || !cue.active || cue.pocket >= 0) return true
      if (!contact) return false
      const other = first === cue ? second : first
      if (!other) return true
      const x = other.x - cue.x, z = other.z - cue.z
      this.cut = Math.atan2(cue.vx * z - cue.vz * x, cue.vx * x + cue.vz * z)
      this.index = other.index
      this.object = other
      this.outgoing = new Track(cue)
      return false
    }
    const other = this.object!
    if (!this.objectDirection) {
      this.whiteSpeed = Math.hypot(cue.vx, cue.vz)
      this.objectSpeed = Math.hypot(other.vx, other.vz)
      if (this.objectSpeed > 1e-7) this.objectDirection = {
        x: other.vx / this.objectSpeed, z: other.vz / this.objectSpeed
      }
    }
    // A safety into a pack can wake all fifteen reds. The next impact
    // ends the local prediction; do not follow the subsequent scatter.
    const done = !!first || expired || !cue.active || cue.pocket >= 0
    if (this.outgoing.append(cue, this.reach - this.incoming.distance, sample || done)) return true
    return done || (!cue.vx && !cue.vz && !cue.vy && !cue.sx && !cue.sz)
  }
}
