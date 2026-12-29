import { HALF_LENGTH as A, HALF_WIDTH as B, POCKETS, RADIUS } from '../game/table.ts'
import type { Simulation } from '../game/types.ts'
import { bounce, clothRestitution, clothThreshold, dampSide, type Body } from './contact.ts'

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
    // Below the slate the pocket net takes out the horizontal momentum.
    b.vx = (POCKETS[pocket].x - b.x) * 5
    b.vz = (POCKETS[pocket].z - b.z) * 5
  } else {
    sim.events.push({ t, kind: 'off', i: b.i, speed })
    sim.outOfBounds.push(b.i)
  }
  b.active = false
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
  if (b.y < .004) {
    leave(b, t, sim, i)
    return true
  }
  // The leather at the back of the pocket absorbs a fast runner. Leave
  // the front open so that a ball skimming a lip is free to escape.
  const radius = p.r - b.r
  if (back > .002 && d > radius) {
    const nx = x / d, nz = z / d
    const speed = b.vx * nx + b.vz * nz
    if (speed > 0) {
      b.x = p.x + nx * radius
      b.z = p.z + nz * radius
      b.vx = .64 * b.vx - .88 * speed * nx
      b.vz = .64 * b.vz - .88 * speed * nz
      b.vy -= .36 * speed
      if (speed > .06) sim.events.push({ t, kind: 'leather', i: b.i, speed, pocket: i })
      return true
    }
  }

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
  if (!b.active) return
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
