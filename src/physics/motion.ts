import type { Ball } from '../game/types.ts'

// Velocity in m/s. The spin vector is R*omega, also in m/s: a rolling
// sphere satisfies sx=vz, sz=-vx. I/(m R²)=2/5 for a solid sphere.
export interface Motion {
  hop?: number
  vx: number, vy: number, vz: number
  sx: number, sy: number, sz: number
}

export interface Body extends Ball, Motion {
  index?: number
  pocket: number
  awake: boolean
  restedAt: number
}

export const G = 9.81
export const SLIDE_DECEL = 2.85

const roll = .105
const drag = .172

export const clothThreshold = .30, clothRestitution = .435

// Measured flight and landing response for a hop. A cushion or a
// settled landing hands motion back to ordinary play.
const hopGravity = 19
export const hopGrip = SLIDE_DECEL / hopGravity

/** Travel in natural roll under dv/dt = -roll - drag*v. */
export function rollingDistance(speed: number) {
  const u = drag * Math.max(0, speed) / roll
  return roll * (u - Math.log1p(u)) / (drag * drag)
}

/** Invert rollingDistance for shot selection. Its derivative is v/(a + kv). */
export function speedForDistance(distance: number) {
  if (distance <= 0) return 0
  let v = Math.sqrt(2 * roll * distance) + drag * distance
  for (let i = 0; i < 5; i++) {
    v -= (rollingDistance(v) - distance) * (roll + drag * v) / v
  }
  return v
}

// One Coulomb impulse at the cloth changes slip by (1 + 5/2) times
// that impulse. Stop exactly at rolling, never reverse the slip.
export function slip(b: Motion, limit: number) {
  const ux = b.vx + b.sz, uz = b.vz - b.sx
  const length = Math.sqrt(ux * ux + uz * uz)
  if (length === 0) return 0
  const impulse = Math.min(limit, length / 3.5)
  const x = -ux * impulse / length, z = -uz * impulse / length
  b.vx += x
  b.vz += z
  b.sx -= 2.5 * z
  b.sz += 2.5 * x
  return impulse
}

export function kick(b: Body, dt: number) {
  if (!b.active || b.y !== b.r || b.vy !== 0 || b.pocket >= 0) {
    if (!b.active || b.pocket >= 0) {
      b.hop = 0
      b.vy -= pocketGravity(b) * dt
    } else b.vy -= (G + (b.hop ?? 0) * (hopGravity - G)) * dt
    return
  }
  // At high rates of spin the cloth resists the developing roll. Apply
  // the resisting torque only while sliding builds forward spin, capped
  // by available friction. Rolling and screw use their own losses.
  const spin2 = b.sx * b.sx + b.sz * b.sz
  const forward = b.sx * b.vz - b.sz * b.vx
  if (spin2 > .82 * .82 && forward - spin2 > 1e-9) {
    const ux = b.vx + b.sz, uz = b.vz - b.sx
    const skid = Math.min(dt, Math.sqrt(ux * ux + uz * uz) / (3.5 * SLIDE_DECEL))
    const u = Math.sqrt(spin2)
    const brake = Math.min(1.5, 2.3 * (u - .82))
    const keep = 1 - skid * brake / u
    b.sx *= keep
    b.sz *= keep
  }
  const sliding = slip(b, SLIDE_DECEL * dt)
  if (sliding >= SLIDE_DECEL * dt) return
  const speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz)
  const loss = -(speed + roll / drag) * Math.expm1(-drag * (dt - sliding / SLIDE_DECEL))
  if (speed <= loss) {
    b.vx = b.vz = b.sx = b.sz = 0
    return
  }
  b.vx *= 1 - loss / speed
  b.vz *= 1 - loss / speed
  b.sx = b.vz
  b.sz = -b.vx
}

// Torsional drag remains after the centre stops. A finite contact patch
// damps fast spin more strongly and brings the tail to exact rest.
export function dampSide(b: Motion, dt: number) {
  const loss = (.22 + .36 * Math.abs(b.sy)) * dt
  b.sy = Math.sign(b.sy) * Math.max(0, Math.abs(b.sy) - loss)
}

// Free drops measured in middle wells have the same curvature as
// shallow hops. Use speed squared over a radius to ease off the shelf.
// The rolling inertia factor sets an empirical scale for the transition.
function pocketGravity(b: Body) {
  if (b.y > b.r || b.pocket < 0) return G
  if (!b.active) return hopGravity
  const speed2 = b.vx * b.vx + b.vz * b.vz
  return Math.max(G, Math.min(hopGravity, speed2 / (1.4 * b.r)))
}

export function bounce(b: Motion, incoming: number, free = 1) {
  const hop = b.hop ?? 0
  const threshold = clothThreshold + hop * (.72 - clothThreshold)
  const restitution = clothRestitution + hop * (.3 - clothRestitution)
  const up = incoming > threshold ? incoming * restitution : 0
  slip(b, (.115 + hop * (hopGrip - .115)) * (incoming + up) * free)
  b.vy = up * free
  if (!b.vy) b.hop = 0
}
