import { cueLift } from '../game/aim.ts'
import { HALF_LENGTH as A, HALF_WIDTH as B, RADIUS as R } from '../game/table.ts'
import type { Ball, Point, Shot } from '../game/types.ts'
import { cushion } from '../physics/contact.ts'
import { strike } from '../physics/delivery.ts'
import { bounce, dampSide, kick, type Body } from '../physics/motion.ts'
import { bodies, dt } from '../physics/flight.ts'
import { nextHit } from '../physics/sweep.ts'

interface Path {
  shot: Shot
  target: Ball
  rails: number
  key: string
  edge: number
  length: number
}

/** A fast, single-white construction for bank shots. End at the first
 * obstacle. No potting, scoring, pack movement or after-contact rollout.
 * A slide is approximated by short chords; a rolling leg is straight. */
function project(objects: Body[], moving: Body[], allowed: Set<number>, shot: Shot): Path | undefined {
  const b = moving[0]
  strike(b, shot)
  let length = 0, rails = 0, key = '', previous = 0, clearance = 0
  for (let n = 0; n < 260; n++) {
    const air = b.vy !== 0 || b.y !== R
    const slip = (b.vx + b.sz) ** 2 + (b.vz - b.sx) ** 2
    const step = air ? dt : slip > 1e-9 ? 4 * dt : 14 * dt
    kick(b, (previous + step) / 2)
    previous = step
    let left = step
    while (left > 1e-10) {
      const { first, second, t, nx, nz, pocket, gap } = nextHit(objects, moving, left, clearance)
      clearance = gap
      const v = Math.sqrt(b.vx * b.vx + b.vz * b.vz)
      if (v < .03) return
      length += v * t
      b.x += b.vx * t
      b.z += b.vz * t
      b.y += b.vy * t
      if (Math.abs(b.x) > A || Math.abs(b.z) > B || length > 9) return
      left -= t
      if (!first) break
      if (second) {
        if (!allowed.has(second.i) || !rails) return
        const edge = Math.abs((b.x - second.x) * b.vz - (b.z - second.z) * b.vx) / (2 * R * v)
        return { shot, target: second, rails, key: key + second.i, edge, length }
      }
      if (++rails > 4) return
      key += nx > .99 ? 'L' : nx < -.99 ? 'R' : nz > .99 ? 'N' : nz < -.99 ? 'S' : 'J'
      cushion(b, nx, nz, pocket)
    }
    if (b.y < R) {
      b.y = R
      bounce(b, Math.max(0, -b.vy))
    } else if (!air && b.sy) dampSide(b, step)
  }
}

// Different speeds and contacts cover distinct sliding and rolling regimes.
const strokes = [
  [.47, 0, 0], [.58, .55, 0], [.68, .30, 0], [.72, 0, 0],
  [.55, .42, .5], [.55, .42, -.5], [.63, .12, .4], [.63, .12, -.4]
]

// Behind a close blocker the raised cue changes the line dramatically.
// Only try the wider tip offsets if normal strokes found no solid contact.
const recovery = [
  [.52, .3, .7], [.52, .3, -.7], [.61, -.55, .7], [.61, -.55, -.7],
  [.7, -.55, .7], [.7, -.55, -.7], [.7, .55, .7], [.7, .55, -.7],
  [.7, 0, .4], [.7, 0, -.4]
]

/** Filter blocked sectors, then compare routes through their first object
 * contact. Keep independent cushion sequences, even if one easy route
 * produced a dozen neighbouring headings. All finalists are played and
 * refereed by the full solver in chooseTurn. */
export function bankFan(balls: Ball[], cue: Point, on: Ball[]) {
  if (!on.length) return []
  const objects = bodies(balls.filter(b => b.active && b.i !== 0))
  const allowed = new Set(on.map(b => b.i))
  const white = bodies([{ ...balls[0], x: cue.x, z: cue.z }])[0]
  white.awake = true
  const moving = [white]
  const start = cue === balls[0] ? balls : [white, ...balls.slice(1)]
  const headings: Point[] = []
  for (let i = -360; i < 360; i++) {
    const a = i * Math.PI / 360, x = Math.cos(a), z = Math.sin(a)
    const wall = Math.min(.25, x ? ((x > 0 ? A - R : R - A) - cue.x) / x : Infinity,
      z ? ((z > 0 ? B - R : R - B) - cue.z) / z : Infinity)
    let blocked = false
    for (const u of objects) {
      const dx = u.x - cue.x, dz = u.z - cue.z
      const along = Math.min(wall, Math.max(0, dx * x + dz * z))
      if ((dx - along * x) ** 2 + (dz - along * z) ** 2 < (2 * R) ** 2 - 1e-9) {
        blocked = true
        break
      }
    }
    if (!blocked) headings.push({ x, z })
  }
  const found: Path[] = []
  // Spend the angular resolution on narrow exits. Keep an even sampling
  // around the table if most headings are unobstructed.
  const stride = Math.max(1, Math.ceil(headings.length / 280))
  for (const series of [strokes, recovery]) {
    if (found.some(l => !l.key.includes('J') && l.edge < .5)) break
    for (let i = 0; i < headings.length; i += stride) {
      for (const [power, vertical, side] of series) {
        const shot = { direction: headings[i], power, vertical, side, elevation: .035 }
        white.x = cue.x
        white.y = R
        white.z = cue.z
        shot.elevation = cueLift(start, shot)
        const line = project(objects, moving, allowed, shot)
        if (line) found.push(line)
      }
    }
  }
  const cost = (l: Path) => l.edge + .11 * l.length + .12 * l.rails + (l.key.includes('J') ? 1 : 0)
  found.sort((a, b) => cost(a) - cost(b))
  const kept: Path[] = []
  for (const same of [false, true]) for (const line of found) {
    if (kept.some(l => l.key === line.key && (!same || l.shot.power === line.shot.power))) continue
    kept.push(line)
    if (kept.length >= 8) return kept
  }
  return kept
}
