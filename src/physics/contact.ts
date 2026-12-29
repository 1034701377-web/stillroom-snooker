import { TIP_OFFSET } from '../game/table.ts'
import type { Ball, Point, Shot } from '../game/types.ts'

// Velocity in m/s. The spin vector is R*omega, also in m/s: a rolling
// sphere satisfies sx=vz, sz=-vx. I/(m R²)=2/5 for a solid sphere.
interface Motion {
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
/** Ratio R*omega/speed at maximum follow. The cue tip's geometric reach
 * exceeds the effective lever once tip compression and slip are included. */
export const VERTICAL_SPIN_GAIN = 1
export const SIDE_SPIN_GAIN = 1.18
const roll = .105
const drag = .172

// The soft-stroke and break ranges meet with the same value and slope.
// Taper the offset below pocket weight so a feather touch tends to zero.
const knee = .16, offset = .12
const drive = 3.47, acceleration = 5.99
const softDrive = drive + 2 * offset / knee
const softAcceleration = acceleration - offset / (knee * knee)

// Off-centre strikes divert some of the impulse into rotation. Share the
// same transfer with the inverse used for position play.
function transfer(vertical: number, side: number) {
  return 1 - .12 * TIP_OFFSET ** 2 * Math.min(1, vertical * vertical + side * side)
}

export function cueSpeed(power: number, vertical = 0, side = 0) {
  const p = Math.min(1, Math.max(0, power))
  const speed = p < knee ? p * (softDrive + softAcceleration * p) : offset + p * (drive + acceleration * p)
  return speed * transfer(vertical, side)
}

export function powerForSpeed(speed: number, vertical = 0, side = 0) {
  speed /= transfer(vertical, side)
  if (speed >= cueSpeed(1)) return 1
  const soft = speed < cueSpeed(knee)
  const v = Math.max(0, soft ? speed : speed - offset)
  const a = soft ? softAcceleration : acceleration
  const b = soft ? softDrive : drive
  return 2 * v / (b + Math.sqrt(b * b + 4 * a * v))
}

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
function slip(b: Motion, limit: number) {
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
    b.vy -= G * dt
    return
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

export const clothThreshold = .30, clothRestitution = .435

export function bounce(b: Motion, incoming: number) {
  const up = incoming > clothThreshold ? incoming * clothRestitution : 0
  // Short vertical impulses below the rebound threshold stay in the nap.
  slip(b, .115 * (incoming + up))
  b.vy = up
}

function launch(b: Motion, shot: Shot) {
  const d = shot.direction, len = Math.sqrt(d.x * d.x + d.z * d.z)
  const x = d.x / len, z = d.z / len
  const elevation = Math.min(Math.PI / 3, Math.max(0, shot.elevation))
  const c = Math.cos(elevation), s = Math.sin(elevation)
  const scale = 1 / Math.max(1, Math.sqrt(shot.side ** 2 + shot.vertical ** 2))
  const side = shot.side * scale * TIP_OFFSET, follow = shot.vertical * scale * TIP_OFFSET
  const speed = cueSpeed(shot.power, shot.vertical, shot.side)
  const forwardSpin = speed * VERTICAL_SPIN_GAIN * shot.vertical * scale
  const sideSpin = SIDE_SPIN_GAIN * speed * shot.side * scale
  // Squirt is opposite to tip offset. With an elevated cue, the horizontal
  // spin component subsequently curves the path back across the initial line.
  const squirt = side * (.115 - .037 * side * side)
  const v = speed * c / Math.sqrt(1 + squirt * squirt)
  b.vx = v * (x + squirt * z)
  b.vz = v * (z - squirt * x)
  b.sx = forwardSpin * z + sideSpin * x * s
  b.sy = sideSpin * c
  b.sz = -forwardSpin * x + sideSpin * z * s
  bounce(b, speed * s)
  return { x, z, c, s, side, follow, speed }
}

/** Horizontal launch tangent after squirt and the first cloth impulse.
 * A raised cue with side can still swerve away from this line in play. */
export function initialDirection(shot: Shot): Point {
  const motion = { vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0 }
  const { x, z } = launch(motion, shot)
  const speed = Math.hypot(motion.vx, motion.vz)
  return speed ? { x: motion.vx / speed, z: motion.vz / speed } : { x, z }
}

export function strike(b: Body, shot: Shot) {
  const { x, z, c, s, side, follow, speed } = launch(b, shot)
  // Contact point on the back hemisphere for a possible second tip contact.
  const back = Math.sqrt(1 - side * side - follow * follow)
  return {
    x: b.x + b.r * ((follow * s - back * c) * x - side * z),
    y: b.y + b.r * (back * s + follow * c),
    z: b.z + b.r * ((follow * s - back * c) * z + side * x),
    vx: .66 * speed * x * c, vy: -.66 * speed * s, vz: .66 * speed * z * c
  }
}

/** The normal impulse transfers momentum. Tangential friction couples the
 * two spins; its effective inverse mass is 1 + 1 + 5/2 + 5/2. */
export function collide(a: Body, b: Body, at: number, impulse?: number) {
  const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z
  const distance = Math.sqrt(x * x + y * y + z * z)
  const nx = x / distance, ny = y / distance, nz = z / distance
  const sx = a.sx + b.sx, sy = a.sy + b.sy, sz = a.sz + b.sz
  const vx = a.vx - b.vx, vy = a.vy - b.vy, vz = a.vz - b.vz
  const speed = vx * nx + vy * ny + vz * nz
  const tx = vx - nx * speed + sy * nz - sz * ny
  const ty = vy - ny * speed + sz * nx - sx * nz
  const tz = vz - nz * speed + sx * ny - sy * nx
  const slip = Math.sqrt(tx * tx + ty * ty + tz * tz)
  // A descending cue hitting the crown sees the slate supporting the lower
  // ball. Subtract that constrained degree of freedom from the inverse mass.
  // Its vertical restitution approaches that of the ball/cloth pair.
  const backed = ny < 0 ? b.y === b.r && b.vy === 0 : a.y === a.r && a.vy === 0
  const support = backed ? ny * ny : 0
  const normal = impulse ?? (1.972 - .537 * support) * speed / (2 - support)
  const friction = .021 + .037 / (1 + 2 * slip)
  const scale = slip > 0 ? Math.min(1 / 7, normal * friction / slip) : 0
  const jx = nx * normal + tx * scale
  const jy = ny * normal + ty * scale
  const jz = nz * normal + tz * scale
  a.vx -= jx
  a.vy -= jy
  a.vz -= jz
  b.vx += jx
  b.vy += jy
  b.vz += jz
  const dx = 2.5 * (nz * jy - ny * jz)
  const dy = 2.5 * (nx * jz - nz * jx)
  const dz = 2.5 * (ny * jx - nx * jy)
  a.sx += dx
  a.sy += dy
  a.sz += dz
  b.sx += dx
  b.sy += dy
  b.sz += dz
  // The bed supports a grounded ball during contact. A sufficiently hard
  // upward component can still lift it clear of the cloth.
  if (a.y === a.r && a.vy < .12) a.vy = 0
  if (b.y === b.r && b.vy < .12) b.vy = 0
  return speed
}

/** A centre-line shot into two resting reds should split the pair. For an
 * exact double contact, solve the two normal impulses together. The shared
 * striker contributes n1·n2 to each off-diagonal term of the mass matrix. */
export function splitHit(a: Body, b: Body, all: Body[], at: number) {
  if (b.awake || a.y !== a.r || a.vy !== 0 || all.length < 3) return
  const nx = (b.x - a.x) / (b.r + a.r), nz = (b.z - a.z) / (b.r + a.r)
  const u = a.vx * nx + a.vz * nz
  for (const c of all) {
    if (c.awake || !c.active || c === b) continue
    const x = c.x - a.x, z = c.z - a.z, r = a.r + c.r
    if (Math.abs(x * x + z * z - r * r) > 1e-11) continue
    const v = (a.vx * x + a.vz * z) / r
    if (v <= 0) continue
    const dot = (nx * x + nz * z) / r
    const scale = 1.972 / (4 - dot * dot)
    const j1 = (2 * u - dot * v) * scale, j2 = (2 * v - dot * u) * scale
    if (j1 <= 0 || j2 <= 0) continue
    const left = { ...a }, right = { ...a }
    const speed = collide(left, b, at, j1)
    const otherSpeed = collide(right, c, at, j2)
    a.vx = left.vx + right.vx - a.vx
    a.vy = left.vy + right.vy - a.vy
    a.vz = left.vz + right.vz - a.vz
    a.sx = left.sx + right.sx - a.sx
    a.sy = left.sy + right.sy - a.sy
    a.sz = left.sz + right.sz - a.sz
    return { ball: c, speed, otherSpeed }
  }
}

export function cushion(b: Body, nx: number, nz: number) {
  const speed = -(b.vx * nx + b.vz * nz)
  if (speed <= 0) return 0
  // The rail nose is above centre. Project the contact patch's slip onto
  // the rail, including running side and the tilted horizontal spin axis.
  const h = .34, l = Math.sqrt(1 - h * h)
  const travel = -b.vx * nz + b.vz * nx
  const spinNormal = b.sx * nx + b.sz * nz
  const spinAlong = -b.sx * nz + b.sz * nx
  // A hard normal impact, backspin and a shallow brush each reduce
  // restitution. Use dimensionless local ratios on curved jaws as well.
  const draw = Math.min(1, Math.max(0, -spinAlong / speed))
  const glance = travel * travel / (travel * travel + 4 * speed * speed)
  const restitution = .959 - .04 * speed / (2 + speed) - .05 * draw - .055 * glance
  const normal = speed * (1 + restitution)
  // Couple the two friction impulses with an elliptical limit. The rubber
  // grips a little more strongly when the ball is still drawing back.
  const slipT = travel + h * spinNormal + l * b.sy
  const slipY = b.vy - l * spinAlong
  const shear = slipT * (.252 + .165 * draw)
  const vertical = slipY / 3.5
  const scale = 1 / Math.max(1, Math.hypot(shear / .146, vertical / .107) / normal)
  const tangential = -shear * scale
  b.vx += normal * nx - tangential * nz
  b.vz += normal * nz + tangential * nx
  b.sy += 2.5 * l * tangential
  // The bed supports a grounded ball. In flight the same impulse must
  // change the vertical velocity as well as spin, even on descent.
  const lift = vertical * Math.min(1, 1.28 * scale)
  if (b.y > b.r || b.vy > 0) b.vy -= lift
  else if (b.y < b.r || b.vy < 0) {
    // Below the lip the nose bears down on the ball. Friction can slow a
    // fall, but cannot flick the ball back up through the overhanging jaw.
    b.vy = Math.min(0, b.vy - lift)
  }
  const turn = 2.5 * l * lift
  b.sx += 2.5 * h * tangential * nx - turn * nz
  b.sz += 2.5 * h * tangential * nz + turn * nx
  return speed
}
