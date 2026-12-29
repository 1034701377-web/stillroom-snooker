import { HALF_LENGTH as A, HALF_WIDTH as B, POCKETS, pocketDepth } from '../game/table.ts'
import type { Point } from '../game/types.ts'

// One construction for the rendered cloth and the analytic collision surfaces.
// A gentler shoulder runs from the straight rail to the rounded jaw.
// The circles are internally tangent. Their centres differ by the radii
// difference along the common normal, also after offsetting for a ball.
function shape(u: number, radius: number, degrees: number, facing: number,
               outer: number, turnDegrees: number) {
  const angle = degrees * Math.PI / 180, turn = turnDegrees * Math.PI / 180
  const cut = u + (outer - radius) * Math.sin(turn)
  const depth = radius + (outer - radius) * (1 - Math.cos(turn))
  return { u, radius, angle, facing, outer, turn, cut, depth }
}

const corner = shape(.116, .070, 40, .043, .070, 0)
const middle = shape(.098, .038, 90, .027, .098, 10)
const maxCut = Math.max(corner.cut, middle.cut)

/** The ball loads a patch of rubber, so the backing of the facing
 * cannot take over at a single tangent point. Ramp it in over a
 * quarter radius of centre travel along the shoulder. */
export function facingWeight(pocket: number, nx: number, nz: number, radius: number) {
  const side = POCKETS[pocket].x === 0
  const sine = side ? Math.abs(nx) : Math.min(Math.abs(nx), Math.abs(nz))
  const shoulder = side ? middle : corner
  const t = Math.min(1, sine * (shoulder.outer + radius) / (.25 * radius))
  return t * t * (3 - 2 * t)
}

export const cushionPaths: Point[][] = []
export const flats: { x: number, z: number, nx: number, nz: number, length: number, pocket?: number }[] = []
export const knuckles: { x: number, z: number, r: number, pocket: number, tangent?: Point }[] = []

function flat(from: Point, to: Point, pocket?: number) {
  const x = to.x - from.x, z = to.z - from.z
  const length = Math.hypot(x, z)
  flats.push({ ...from, nx: -z / length, nz: x / length, length, pocket })
}

function rail(x: number, z: number, dx: number, dz: number, length: number,
              start: number, end: number) {
  function cheek(pocket: number, reverse: boolean) {
    const { u, radius, angle, facing, outer, turn, cut, depth } = POCKETS[pocket].x === 0 ? middle : corner
    // Local u points from the cut towards the straight, v towards the bed.
    const point = (u: number, v: number) => {
      const t = reverse ? length - u : u
      return { x: x + dx * t - dz * v, z: z + dz * t + dx * v }
    }
    knuckles.push({ ...point(u, -depth), r: radius, pocket })
    const path: Point[] = []
    const n = turn ? 5 : 0
    if (turn) {
      // Only the rail side of the larger circle is exposed.
      const t = (reverse ? -1 : 1) * Math.cos(turn), s = Math.sin(turn)
      const tangent = { x: dx * t - dz * s, z: dz * t + dx * s }
      knuckles.push({ ...point(cut, -outer), r: outer, pocket, tangent })
    }
    for (let i = 0; i < n; i++) {
      const a = turn * i / n
      path.push(point(cut - outer * Math.sin(a), outer * (Math.cos(a) - 1)))
    }
    for (let i = n; i <= 20; i++) {
      const a = turn + (angle - turn) * (i - n) / (20 - n)
      path.push(point(u - radius * Math.sin(a), radius * Math.cos(a) - depth))
    }
    path.push(point(u - radius * Math.sin(angle) - facing * Math.cos(angle),
                    radius * Math.cos(angle) - depth - facing * Math.sin(angle)))
    return reverse ? path : path.reverse()
  }
  const left = cheek(start, false), right = cheek(end, true)
  flat(left[0], left[1], start)
  flat(left[left.length - 1], right[0])
  flat(right[right.length - 2], right[right.length - 1], end)
  cushionPaths.push(left.concat(right))
}

// Clockwise from the far baulk corner. Each normal points onto the cloth.
rail(-A, -B, 1, 0, A, 0, 1)
rail(0, -B, 1, 0, A, 1, 2)
rail(A, -B, 0, 1, 2 * B, 2, 5)
rail(A, B, -1, 0, A, 5, 4)
rail(0, B, -1, 0, A, 4, 3)
rail(-A, B, 0, -1, 2 * B, 3, 0)

// Project the last point of a facing onto the pocket axis, including
// the ball-centre offset. The two mirrored ends have the same depth.
const seams = POCKETS.map((p, i) => {
  const f = flats.find(face => face.pocket === i)!
  const start = (f.x - p.x) * p.nx + (f.z - p.z) * p.nz
  const along = f.nz * p.nx - f.nx * p.nz
  return { back: start + f.length * Math.max(0, along), offset: f.nx * p.nx + f.nz * p.nz }
})

// In a corner, short sides join the back semicircle tangentially.
// In a middle pocket the rubber already reaches past the diameter.
export function leatherStart(i: number, radius: number) {
  return Math.min(0, seams[i].back + radius * seams[i].offset)
}

/** A stationary ball needs slate below its centre and clearance around
 * its equator. The shelf continues past the straight nose between jaws. */
export function canRest(point: Point, radius: number) {
  const { x, z } = point
  const ax = Math.abs(x), az = Math.abs(z)
  if (ax <= A - radius && az <= B - radius) return true
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false
  let supported = ax <= A && az <= B
  for (const p of POCKETS) {
    const u = x - p.x, v = z - p.z
    const distance2 = u * u + v * v
    if (distance2 < p.r * p.r && pocketDepth(p, x, z) > 1e-12) return false
    // Only the table-facing shelf is playable. The rim behind the hole
    // also has a large radial distance, but belongs to the pocket leather.
    if (distance2 < (p.r + radius) ** 2 && u * Math.sign(p.x) + v * Math.sign(p.z) < 0) supported = true
  }
  if (!supported) return false
  for (const k of knuckles) {
    if (k.tangent && (x - k.x) * k.tangent.x + (z - k.z) * k.tangent.z < 0) continue
    if ((x - k.x) ** 2 + (z - k.z) ** 2 < (radius + k.r) ** 2 - 1e-12) return false
  }
  for (const f of flats) {
    const u = x - f.x, v = z - f.z
    const along = Math.max(0, Math.min(f.length, u * f.nz - v * f.nx))
    if ((u - along * f.nz) ** 2 + (v + along * f.nx) ** 2 < radius ** 2 - 1e-12) return false
  }
  return true
}

/** The smaller quadratic root, written this way to avoid cancellation on
 * thin cuts and nearly touching surfaces. */
export function timeOfContact(c: number, b: number, a: number, limit: number) {
  if (b >= -1e-9 || c > -2 * b * limit) return Infinity
  if (c <= 0) return 0
  const det = b * b - a * c
  return det <= 0 ? Infinity : c / (Math.sqrt(det) - b)
}

// Used with velocity in the solver, and a unit direction in the aiming guide.
export function traceRail(px: number, pz: number, vx: number, vz: number, r: number,
                          limit: number, normal?: Point & { pocket?: number }) {
  let t = limit
  for (let j = 0; j < flats.length; j++) {
    const f = flats[j]
    const v = vx * f.nx + vz * f.nz
    if (v >= -1e-7) continue
    const x = px - f.x, z = pz - f.z
    const d = x * f.nx + z * f.nz
    if (d < 0 || d > r - v * t) continue
    const dt = Math.max(0, (r - d) / v)
    const u = (x + dt * vx) * f.nz - (z + dt * vz) * f.nx
    if (u < 0 || u > f.length || dt >= t) continue
    t = dt
    if (normal) {
      normal.x = f.nx
      normal.z = f.nz
      normal.pocket = f.pocket
    }
  }
  const ax = Math.abs(px), az = Math.abs(pz)
  const reach = r + t * (Math.abs(vx) + Math.abs(vz))
  if (az + reach < B - maxCut || (ax - reach > middle.cut && ax + reach < A - corner.cut)) return t
  for (let j = 0; j < knuckles.length; j++) {
    const k = knuckles[j]
    const x = px - k.x, z = pz - k.z
    const radius = r + k.r
    const dt = timeOfContact(x * x + z * z - radius * radius,
      x * vx + z * vz, vx * vx + vz * vz, t)
    if (dt >= t) continue
    if (k.tangent && (x + dt * vx) * k.tangent.x + (z + dt * vz) * k.tangent.z < 0) continue
    t = dt
    if (normal) {
      const dx = x + dt * vx, dz = z + dt * vz
      const length = Math.sqrt(dx * dx + dz * dz)
      normal.x = dx / length
      normal.z = dz / length
      normal.pocket = k.pocket
    }
  }
  return t
}

/** Distance along a unit ray to the actual cushion nose or pocket leather. */
export function railDistance(point: Point, direction: Point, radius: number) {
  const { x, z } = point, { x: dx, z: dz } = direction
  const speed2 = dx * dx + dz * dz
  if (!speed2) return 0
  let t = traceRail(x, z, dx, dz, radius, 2 * (A + B))
  for (let i = 0; i < POCKETS.length; i++) {
    const p = POCKETS[i]
    const u = x - p.x, v = z - p.z
    // Stop the ball-centre ray on the same short sides as the solver.
    // A zero-radius ray still measures cue clearance to the actual nose.
    if (radius > 0) {
      const across = p.nx * dz - p.nz * dx
      if (across) {
        const side = (Math.sign(across) * (p.r - radius) - (p.nx * v - p.nz * u)) / across
        if (side >= 0 && side < t) {
          const back = (u + dx * side) * p.nx + (v + dz * side) * p.nz
          if (back <= 0 && back >= leatherStart(i, radius)) t = side
        }
      }
    }
    const dot = u * dx + v * dz
    const det = dot * dot - speed2 * (u * u + v * v - (p.r - radius) ** 2)
    if (det < 0) continue
    const exit = (Math.sqrt(det) - dot) / speed2
    if (exit < 0 || exit >= t) continue
    if ((u + dx * exit) * Math.sign(p.x) + (v + dz * exit) * Math.sign(p.z) > 0) t = exit
  }
  return t
}
