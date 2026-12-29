import { HALF_LENGTH as A, HALF_WIDTH as B, POCKETS, RADIUS } from '../game/table.ts'
import type { Simulation } from '../game/types.ts'
import { leatherStart } from './geometry.ts'
import { bounce, clothRestitution, clothThreshold, dampSide, type Body } from './motion.ts'

export const potHeight = .004

const side = POCKETS[1], corner = POCKETS[2]
const sideReach = side.r + RADIUS
const cornerReach = corner.r + RADIUS - (Math.abs(corner.x) - A)
const pocketReach = Math.max(sideReach - (Math.abs(side.z) - B), cornerReach)

/** Keep the lip's curved support resolved even at break speed. An ordinary
 * shot can travel more than a radius between cloth samples. Only refine
 * steps in which a moving centre could reach a pocket. */
export function pocketSteps(moving: Body[], dt: number) {
  let steps = 1
  for (const b of moving) {
    if (!b.active) continue
    const span = dt * (Math.abs(b.vx) + Math.abs(b.vz))
    if (span <= .004 || Math.abs(b.z) + span < B - pocketReach) continue
    const x = Math.abs(b.x)
    if (x - span > sideReach && x + span < A - cornerReach) continue
    steps = Math.max(steps, Math.ceil(span / .004))
  }
  return steps
}

function leave(b: Body, t: number, sim: Simulation, pocket: number) {
  const speed = Math.sqrt(b.vx ** 2 + b.vy ** 2 + b.vz ** 2)
  if (pocket >= 0) {
    sim.events.push({ t, kind: 'pot', i: b.i, speed, pocket })
    sim.potted.push(b.i)
  } else {
    sim.events.push({ t, kind: 'off', i: b.i, speed })
    sim.outOfBounds.push(b.i)
  }
  b.active = false
}

// Beyond the ends of the rubber, two short sides meet a semicircle.
// A sliding contact with zero incidence still supports the ball.
function touchLining(b: Body, t: number, sim: Simulation, x: number, z: number, d: number, back: number) {
  const i = b.pocket, p = POCKETS[i], radius = p.r - b.r
  if (d <= radius) return false
  const leather = back >= leatherStart(i, b.r)
  if (!leather && b.active) return false
  // Below the jaws the well follows the whole slate cut, including
  // the arc in front of the diameter.
  const side = b.active ? Math.min(0, back) : 0
  const dx = x - side * p.nx, dz = z - side * p.nz
  const distance = side < 0 ? Math.hypot(dx, dz) : d
  const overlap = distance - radius
  if (overlap <= 0) return false
  const nx = dx / distance, nz = dz / distance
  const speed = b.vx * nx + b.vz * nz
  if (b.active && speed <= 0) return false
  b.x -= nx * overlap
  b.z -= nz * overlap
  if (speed <= 0) return true
  // A straight flight conserves angular momentum about the pocket.
  // h is the tangential speed at the arc. The outgoing line meets
  // the short side first if its side intersection is in front of
  // the diameter, even when the step crossed the join.
  const h = (x * b.vz - z * b.vx) / radius
  const forward = b.vx * p.nx + b.vz * p.nz
  const across = b.vz * p.nx - b.vx * p.nz
  const impact = b.active && forward + Math.sign(across) * h <= 0
    ? Math.abs(across)
    : Math.sqrt(Math.max(0, b.vx * b.vx + b.vz * b.vz - h * h))
  // The full reaction limits shear. Only incidence can bounce or
  // make a sound, so a continuous tangent slide has no new impacts.
  const along = b.vz * nx - b.vx * nz
  const shear = .36 * Math.max(-speed, Math.min(speed, along))
  const rebound = .24 * impact
  b.vx += nz * shear - (speed + rebound) * nx
  b.vz -= nx * shear + (speed + rebound) * nz
  // A downward deflection cannot consume more than the horizontal
  // kinetic energy lost here, even if the ball is already falling.
  const loss = speed * speed - rebound * rebound + shear * (2 * along - shear)
  b.vy = Math.max(b.vy - .36 * speed, -Math.sqrt(b.vy * b.vy + loss))
  if (impact > .06 && leather && b.y > -b.r)
    sim.events.push({ t, kind: 'leather', i: b.i, speed: impact, pocket: i })
  return true
}

// Clearing the cushion and reaching the net are separate. The leather
// extends about one radius below the bed. A committed pot can still hit
// that wall, but can never rejoin play or strike a live ball.
function descend(b: Body, t: number, sim: Simulation) {
  const p = POCKETS[b.pocket]
  // Clamp against the front chord first. A later radial correction
  // towards the centre cannot put the ball back through the chord.
  const back = (b.x - p.x) * p.nx + (b.z - p.z) * p.nz
  const overlap = b.r - p.shelf - back
  if (overlap > 0) {
    b.x += overlap * p.nx
    b.z += overlap * p.nz
    const speed = Math.min(0, b.vx * p.nx + b.vz * p.nz)
    b.vx -= speed * p.nx
    b.vz -= speed * p.nz
  }
  const dx = b.x - p.x, dz = b.z - p.z
  touchLining(b, t, sim, dx, dz, Math.hypot(dx, dz), Math.max(back, b.r - p.shelf))
  if (b.y > -b.r) return
  // The net gathers the ball towards its centre without adding energy.
  const x = b.x - p.x, z = b.z - p.z, distance = Math.hypot(x, z)
  const drift = distance ? Math.min(5, Math.hypot(b.vx, b.vz) / distance) : 0
  b.vx = -x * drift
  b.vz = -z * drift
}

/** Contact with a pocket is first a loss of support. The ball can still
 * cross the lip, rattle off a facing or come back onto the table. */
function overPocket(b: Body, i: number, t: number, sim: Simulation) {
  const p = POCKETS[i]
  const x = b.x - p.x, z = b.z - p.z
  const back = x * p.nx + z * p.nz
  const front = back + p.shelf
  if (front <= 1e-12) return false
  const d = Math.sqrt(x * x + z * z)
  // A jump can clear the whole opening. Do not engage the back leather
  // until the sphere has descended within its reach.
  if (b.y > .055) return d < p.r
  if (d >= p.r && (b.pocket !== i || back <= 0)) return false
  b.pocket = i
  if (b.y < potHeight) {
    leave(b, t, sim, i)
    descend(b, t, sim)
    return true
  }

  if (touchLining(b, t, sim, x, z, d, back)) return true

  // Cross-section through the cloth edge: the centre rolls along an arc
  // of radius R about the lip until gravity separates ball and slate.
  const depth = Math.min(front, p.r - d)
  const len2 = depth * depth + b.y * b.y
  if (depth > 0 && len2 < b.r * b.r) {
    const len = Math.sqrt(len2)
    // Along the front edge gravity acts perpendicular to the lip. A
    // drifting hanger must not be drawn sideways towards the pocket axis.
    const nx = (depth === front ? p.nx : -x / d) * depth / len
    const nz = (depth === front ? p.nz : -z / d) * depth / len
    const ny = b.y / len
    const impulse = Math.max(0, -(b.vx * nx + b.vy * ny + b.vz * nz))
    b.vx += nx * impulse
    b.vy += ny * impulse
    b.vz += nz * impulse
    // A cloth-wrapped edge yields under a fast impact. Let a slow
    // hanger roll back up, but dissipate the shock on a hard rattle.
    if (impulse > clothThreshold && b.vy > 0) b.vy *= clothRestitution
    b.x += nx * (b.r - len)
    b.y += ny * (b.r - len)
    b.z += nz * (b.r - len)
  }
  return true
}

export function bed(b: Body, t: number, sim: Simulation, dt = 1 / 240) {
  if (!b.active) {
    if (b.pocket >= 0) descend(b, t, sim)
    return
  }
  if (b.sy && b.y === b.r && !b.vy && b.pocket < 0) dampSide(b, dt)
  const ax = Math.abs(b.x), az = Math.abs(b.z)
  let onSlate = ax <= A && az <= B
  if (az > B - pocketReach && (ax < sideReach || ax > A - cornerReach || b.pocket >= 0)) {
    const index = (b.z < 0 ? 0 : 3) + (ax < sideReach ? 1 : b.x < 0 ? 0 : 2)
    if (overPocket(b, index, t, sim)) return
    // A ball can be past the line of the straight cushion but still
    // supported by the shelf between the jaws and the slate cut-out.
    if (!onSlate && b.y <= .055) {
      const p = POCKETS[index]
      onSlate = (b.x - p.x) ** 2 + (b.z - p.z) ** 2 < (p.r + b.r) ** 2
    }
  }
  b.pocket = -1
  if (!onSlate) {
    leave(b, t, sim, -1)
  } else if (b.y < b.r || (b.y === b.r && b.vy < 0)) {
    const incoming = Math.max(0, -b.vy)
    b.y = b.r
    bounce(b, incoming)
    if (incoming > .12) sim.events.push({ t, kind: 'cloth', i: b.i, speed: incoming })
  }
}
