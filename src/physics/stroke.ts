import type { Simulation } from '../game/types.ts'
import type { strike } from './delivery.ts'
import type { Body } from './motion.ts'

const touch = .0002

/** Observations for the referee. A jump foul depends on what the cue
 * passed over, when it struck a ball, and which side it landed on. */
export function observe(cue: Body, objects: Body[], tip: ReturnType<typeof strike>, sim: Simulation) {
  const initial = new Set<number>()
  for (const b of objects) {
    if (b === cue) continue
    const x = b.x - cue.x, z = b.z - cue.z
    if (x * x + z * z > (cue.r + b.r + touch) ** 2) continue
    initial.add(b.i)
    if (x * cue.vx + z * cue.vz > 1e-9) sim.pushedTouching.push(b.i)
  }
  const crossed = new Map<Body, { x: number, z: number, hit: boolean }>()
  let first: Body | undefined
  let deflected = false
  let checkTip = false

  function contact(other: Body | undefined) {
    if (other && sim.firstHits.length === 0) {
      // Evaluate all contacts at the instant of the first impulse. Sequential
      // impulses can otherwise hide one half of a simultaneous split hit.
      sim.firstHits.push(other.i)
      for (const b of objects) {
        if (b === cue || b === other || !b.active) continue
        const x = b.x - cue.x, y = b.y - cue.y, z = b.z - cue.z
        if (x * x + y * y + z * z > (b.r + cue.r + 1e-6) ** 2) continue
        if (x * (cue.vx - b.vx) + y * (cue.vy - b.vy) + z * (cue.vz - b.vz) > 1e-9) {
          sim.firstHits.push(b.i)
        }
      }
      if (!initial.has(other.i)) checkTip = true
    }
    if (other) {
      const overlap = crossed.get(other)
      if (overlap) overlap.hit = true
    }
    if (first && first !== other) deflected = true
    if (!first && other && !initial.has(other.i)) first = other
  }

  function flight(dt: number) {
    if (!cue.active || deflected || sim.jumpFoul ||
        Math.max(cue.y, cue.y + dt * cue.vy) < cue.r + .0001) return
    for (const b of objects) {
      if (b === cue || !b.active || (first && b !== first) || crossed.has(b)) continue
      const vx = cue.vx - b.vx, vz = cue.vz - b.vz
      const x = b.x - cue.x, z = b.z - cue.z
      const speed2 = vx * vx + vz * vz
      if (!speed2) continue
      const q = Math.max(0, Math.min(dt, (x * vx + z * vz) / speed2))
      if ((x - vx * q) ** 2 + (z - vz * q) ** 2 < (cue.r + b.r - 1e-7) ** 2) {
        crossed.set(b, { x: vx, z: vz, hit: first === b })
      }
    }
  }

  function tick(t: number) {
    if (checkTip) {
      if (t > .0085 || !cue.active) checkTip = false
      else {
        // A very fine edge lets the cue ball escape the follow-through.
        const s = t * (1 - t / .018)
        const x = cue.x - tip.x - tip.vx * s
        const y = cue.y - tip.y - tip.vy * s
        const z = cue.z - tip.z - tip.vz * s
        if (x * x + y * y + z * z < (cue.r - .0001) ** 2) {
          sim.cueStrikes++
          checkTip = false
        }
      }
    }
    if (crossed.size && (cue.y <= cue.r || !cue.active)) {
      for (const [b, v] of crossed) {
        if (!v.hit) {
          sim.jumpFoul = true
          continue
        }
        const side = ((cue.x - b.x) * v.x + (cue.z - b.z) * v.z) / Math.hypot(v.x, v.z)
        if (!cue.active || !b.active || Math.abs(side) < touch) sim.jumpReview = true
        else if (side > 0) sim.jumpFoul = true
      }
      crossed.clear()
    }
  }

  return { contact, flight, tick }
}
