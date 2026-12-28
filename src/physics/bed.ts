import { HALF_LENGTH as A, HALF_WIDTH as B, POCKETS } from '../game/table.ts'
import type { Simulation } from '../game/types.ts'
import { bounce, type Body } from './contact.ts'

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
  const d = Math.sqrt(x * x + z * z)
  // A jump can clear the whole opening. Do not engage the back leather
  // until the sphere has descended within its reach.
  if (b.y > .055) return d < p.r
  const back = p.x === 0 ? z * Math.sign(p.z)
    : (x * Math.sign(p.x) + z * Math.sign(p.z)) * Math.SQRT1_2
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
      if (speed > .06) sim.events.push({ t, kind: 'cushion', i: b.i, speed })
      return true
    }
  }

  // Cross-section through the cloth edge: the centre rolls along an arc
  // of radius R about the lip until gravity separates ball and slate.
  const depth = p.r - d
  const len2 = depth * depth + b.y * b.y
  if (depth > 0 && len2 < b.r * b.r) {
    const len = Math.sqrt(len2)
    const nx = -x / d * depth / len, ny = b.y / len, nz = -z / d * depth / len
    const impulse = Math.max(0, -(b.vx * nx + b.vy * ny + b.vz * nz))
    b.vx += nx * impulse
    b.vy += ny * impulse
    b.vz += nz * impulse
    b.x += nx * (b.r - len)
    b.y += ny * (b.r - len)
    b.z += nz * (b.r - len)
  }
  return true
}

export function bed(b: Body, t: number, sim: Simulation, dt = 1 / 240) {
  if (!b.active) return
  // Torsional drag continues after the centre stops. The finite contact
  // patch damps fast spin more strongly and brings the tail to exact rest.
  if (b.sy && b.y === b.r && !b.vy && b.pocket < 0) {
    const loss = (.22 + .36 * Math.abs(b.sy)) * dt
    b.sy = Math.sign(b.sy) * Math.max(0, Math.abs(b.sy) - loss)
  }
  const ax = Math.abs(b.x), az = Math.abs(b.z)
  if (az > B - .041 && (ax < .054 || ax > A - .041 || b.pocket >= 0)) {
    const index = (b.z < 0 ? 0 : 3) + (ax < .1 ? 1 : b.x < 0 ? 0 : 2)
    if (overPocket(b, index, t, sim)) return
  }
  b.pocket = -1
  if (ax > A || az > B) {
    leave(b, t, sim, -1)
  } else if (b.y < b.r || (b.y === b.r && b.vy < 0)) {
    const incoming = Math.max(0, -b.vy)
    b.y = b.r
    bounce(b, incoming)
    if (incoming > .12) sim.events.push({ t, kind: 'cloth', i: b.i, speed: incoming })
  }
}
