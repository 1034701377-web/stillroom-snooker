import { TIP_OFFSET } from '../game/table.ts'
import type { Ball, Point, Shot } from '../game/types.ts'

// Velocity in m/s. The spin vector is R*omega, also in m/s: a rolling
// sphere satisfies sx=vz, sz=-vx. I/(m R²)=2/5 for a solid sphere.
interface Motion {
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
/** Nominal R*omega/speed per unit of follow. The cue tip's geometric reach
 * exceeds the effective lever once tip compression and slip are included. */
export const VERTICAL_SPIN_GAIN = 1
export const SIDE_SPIN_GAIN = 1.18
/** Tangential impulse per unit of normal impulse in a sliding cut. */
export const BALL_FRICTION = .01
const roll = .105
const drag = .172

// The control is a backswing position, including a playable feather touch
// at the lower stop. For soft strokes fit the stopping point on an empty
// bed. At break speeds the useful observation is the first 200 ms of travel.
// Blend across the range where the first cushion starts to intervene.
const feather = .144, drive = 3.426, rise = 5.71
const softEnd = .25, firmStart = .36
function centreSpeed(p: number) {
  const soft = feather + p * (drive + rise * p)
  if (p <= softEnd) return soft
  const firm = .12 + p * (3.47 + 5.99 * p)
  if (p >= firmStart) return firm
  const x = (p - softEnd) / (firmStart - softEnd)
  return soft + (firm - soft) * x * x * (3 - 2 * x)
}

// Off-centre strikes divert some of the impulse into rotation. Share the
// same transfer with the inverse used for position play.
function transfer(vertical: number, side: number) {
  return 1 - .12 * TIP_OFFSET ** 2 * Math.min(1, vertical * vertical + side * side)
}

export function cueSpeed(power: number, vertical = 0, side = 0) {
  const p = Math.min(1, Math.max(0, power))
  return centreSpeed(p) * transfer(vertical, side)
}

export function powerForSpeed(speed: number, vertical = 0, side = 0) {
  speed /= transfer(vertical, side)
  if (speed <= feather) return 0
  if (speed >= centreSpeed(1)) return 1
  if (speed >= centreSpeed(firmStart)) {
    const v = speed - .12
    return 2 * v / (3.47 + Math.sqrt(3.47 ** 2 + 4 * 5.99 * v))
  }
  const v = speed - feather
  let p = 2 * v / (drive + Math.sqrt(drive ** 2 + 4 * rise * v))
  if (p <= softEnd) return p
  // Only this narrow blend needs an iterative inverse.
  for (let i = 0; i < 4; i++) {
    const slope = (centreSpeed(p + 1e-5) - centreSpeed(p - 1e-5)) * 5e4
    p += (speed - centreSpeed(p)) / slope
  }
  return p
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

export const clothThreshold = .30, clothRestitution = .435

// Measured flight and landing response for a hop. A cushion or a
// settled landing hands motion back to ordinary play.
const hopGravity = 19
const hopGrip = SLIDE_DECEL / hopGravity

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

const launchThreshold = .35

function takeoff(b: Motion, down: number, s: number) {
  // Use one arc for all tip offsets through 45 degrees. Above that,
  // blend by normal energy up to the maximum shaft elevation.
  const t = Math.min(1, Math.max(0, 3 - 4 * s * s))
  const hop = t * t * (3 - 2 * t)
  const excess = Math.max(0, down - .38)
  const release = Math.min(1, excess / .03)
  const rise = release * (.3 * down + .255)
  const rebound = Math.max(rise, release * down * clothRestitution)
  b.vy = rise + (1 - hop) * (rebound - rise)
  b.hop = b.vy ? hop : 0
  // Limit added shear to the extra horizontal momentum at release.
  // Keep launch speed increasing with power even on steep strokes.
  const base = .115 * down
  const room = (1 - hopGrip) * (Math.hypot(b.vx, b.vz) - base) * excess / down
  const extra = release * (hopGrip - .115) * down + hopGrip * rise
  const impact = .115 * rebound
  slip(b, base + Math.min(room, impact + hop * (extra - impact)))
}

function launch(b: Motion, shot: Shot) {
  const d = shot.direction, len = Math.sqrt(d.x * d.x + d.z * d.z)
  const x = d.x / len, z = d.z / len
  const elevation = Math.min(Math.PI / 3, Math.max(0, shot.elevation))
  const c = Math.cos(elevation), s = Math.sin(elevation)
  const scale = 1 / Math.max(1, Math.sqrt(shot.side ** 2 + shot.vertical ** 2))
  const top = shot.vertical * scale, off = shot.side * scale
  const side = off * TIP_OFFSET, follow = top * TIP_OFFSET
  const speed = cueSpeed(shot.power, shot.vertical, shot.side)

  // A half-tip or .15 effective tilt gives the full tip response.
  const lean = s + .024 * top
  const radius2 = top * top + off * off
  const t = Math.min(1, (4 * radius2) ** 2 + (lean / .15) ** 2)
  const range = t * t * (3 - 2 * t)

  // Retain the bed-supported stroke at low normal speed. As it
  // unloads, project the same radial squirt onto both tip axes.
  const radial = .116 - .042 * (side * side + follow * follow)
  const low = .08 * top * range
  const pressure = speed * (s + low * c)
  const flight = Math.min(1, Math.max(0, 2 * pressure / launchThreshold - 1))
  const tilt = low + flight * ((.024 * top + radial * follow) * range - low)
  const down = Math.max(0, s + tilt * c), drop = speed * down
  const turn = .08 * c + s * Math.max(0, top)
  const plane = c - tilt * (turn + flight * (s - turn))
  const loss = Math.min(.1, .025 * Math.max(0, Math.abs(top) * speed - 1))
  const gain = .06 * radius2 + (1 - flight) * (top * (.16 - .085 * Math.abs(top)) - loss)
  const forwardSpin = speed * VERTICAL_SPIN_GAIN * shot.vertical * scale * (1 + range * Math.max(-.08, gain))
  const sideSpin = SIDE_SPIN_GAIN * speed * shot.side * scale

  // Squirt depends on total offset. A short lateral impulse turns soft
  // shots earlier. Limit it near roll and keep axial side for the rail.
  const base = side * (.115 - .037 * side * side)
  const bend = .026 * range * off * down / (Math.max(.5, speed) * Math.max(.6, 1 - top))
  const squirt = base + range * (side * radial - base) - bend
  const crossSpin = sideSpin * (s + range * (.81 * lean - s)) - speed * bend
  const v = speed * plane / Math.sqrt(1 + squirt * squirt)
  b.vx = v * (x + squirt * z)
  b.vy = 0
  b.vz = v * (z - squirt * x)
  b.sx = forwardSpin * z + crossSpin * x
  b.sy = sideSpin * c
  b.sz = -forwardSpin * x + crossSpin * z
  b.hop = 0
  if (drop <= launchThreshold) slip(b, .115 * speed * down)
  else takeoff(b, drop, s)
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

/** Fraction of the normal closing speed passed to a like ball at rest.
 * The measured transfer is close to .9925. Retain a small increase
 * at low speed for the measured run-on of soft, rolling contacts. */
export function ballTransfer(speed: number) {
  return .9925 + .003 / (1 + speed * speed)
}

/** The normal impulse transfers momentum. Tangential friction couples the
 * two spins; its effective inverse mass is 1 + 1 + 5/2 + 5/2. */
export function collide(a: Body, b: Body, impulse?: number) {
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
  // Resolve an airborne cut against the bed in two stages. The lower
  // ball receives the ordinary ball impulse before the cloth reacts.
  // Retain the backed response for a steep jump descending onto the crown.
  const upper = ny < 0 ? a : b, lower = ny < 0 ? b : a
  const backed = lower.y === lower.r && lower.vy === 0
  let hop = 0
  if (backed && upper.y > upper.r && upper.pocket < 0 && lower.pocket < 0) {
    // Only the shallow part is measured. Ease into a supported crown
    // hit as downward energy rises from 10% to 20% of translation.
    const down2 = upper.vy ** 2
    const fraction = upper.vy < 0 ? down2 / (down2 + upper.vx ** 2 + upper.vz ** 2) : 0
    const t = Math.max(0, Math.min(1, 2 - 10 * fraction))
    hop = t * t * (3 - 2 * t)
    upper.hop = hop
  }
  const support = backed ? (1 - hop) * ny * ny : 0
  const response = 2 * ballTransfer(speed)
  const normal = impulse ?? (response + (1 + clothRestitution - response) * support) * speed / (2 - support)
  // A sliding contact throws the object ball by at most atan(.01).
  // Vertical slip also couples spin through the supported ball. Keep the
  // extra grip seen on a rolling follow, tapering it to zero on a stun.
  const inverseSlip = slip > 0 ? 1 / slip : 0
  const scale = Math.min(1 / 7, BALL_FRICTION * normal * inverseSlip)
  const grip = Math.min(1 / 7 - scale, .018 * Math.min(normal, Math.abs(ty)) * inverseSlip)
  // Project the vertical term onto the contact plane, including for a
  // raised striker. Neither tangent can reverse its slip.
  const vertical = ty * grip
  const radial = normal - ny * vertical
  const jx = nx * radial + tx * scale
  const jy = ny * radial + ty * scale + vertical
  const jz = nz * radial + tz * scale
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
  if (hop && lower.vy < 0) {
    lower.hop = 1
    bounce(lower, -lower.vy, hop)
  } else if (lower.y === lower.r && lower.vy < .12) lower.vy = lower.hop = 0
  // Preserve the flight response across a second airborne contact.
  if (upper.y === upper.r && upper.vy < .12) upper.vy = upper.hop = 0
  return speed
}

/** A centre-line shot into two resting reds should split the pair. For an
 * exact double contact, solve the two normal impulses together. The shared
 * striker contributes n1·n2 to each off-diagonal term of the mass matrix. */
export function splitHit(a: Body, b: Body, all: Body[]) {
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
    const scale = 2 / (4 - dot * dot)
    const first = u * ballTransfer(u), second = v * ballTransfer(v)
    const j1 = (2 * first - dot * second) * scale, j2 = (2 * second - dot * first) * scale
    if (j1 <= 0 || j2 <= 0) continue
    const left = { ...a }, right = { ...a }
    const speed = collide(left, b, j1)
    const otherSpeed = collide(right, c, j2)
    a.vx = left.vx + right.vx - a.vx
    a.vy = left.vy + right.vy - a.vy
    a.vz = left.vz + right.vz - a.vz
    a.sx = left.sx + right.sx - a.sx
    a.sy = left.sy + right.sy - a.sy
    a.sz = left.sz + right.sz - a.sz
    return { ball: c, speed, otherSpeed }
  }
}

export function cushion(b: Body, nx: number, nz: number, pocket?: number) {
  const speed = -(b.vx * nx + b.vz * nz)
  if (speed <= 0) return 0
  b.hop = 0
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
  const rolling = Math.min(1, Math.max(0, spinAlong / speed))
  // A rolling ball loads the rubber above its equator. The added return
  // fades on a light brush, and is absent on a stun or screw shot.
  const support = .024 * rolling * speed * speed / (speed * speed + 1.5)
  // Gross travel shears the contact patch. Compare it with the
  // friction scale of the normal impact, preserving the compliant
  // response at small shear and the same limit on either side.
  // The short, backed facings have a different response to tangential
  // load. Do not extrapolate the long rail's sliding fit into a jaw.
  const facing = pocket !== undefined
  const grip = facing ? .146 : .148, flex = (grip * speed) ** 2
  const along2 = travel * travel
  const slide = facing ? 0 : along2 * along2 / (along2 * along2 + 4 * flex * flex)
  const square = .959 + support - .04 * speed / (2 + speed)
  const sliding = .923 + .038 * rolling
  const brush = facing ? .055 : .006 + .024 * rolling
  const restitution = square + slide * (sliding - square) - .05 * draw - brush * glance
  const normal = speed * (1 + restitution)
  // Couple the two friction impulses with an elliptical limit. The rubber
  // grips a little more strongly when the ball is still drawing back.
  // The net shear acts closer to the equator as the rubber slides.
  // Use the same effective arm for surface slip and angular impulse.
  const arm = h * (1 - slide * (1 - .25 * rolling * rolling))
  const slipT = travel + arm * spinNormal + l * b.sy
  const slipY = b.vy - l * spinAlong
  const partial = flex / (flex + slipT * slipT)
  const compliant = .252 - .084 * partial
  const slidingGrip = .283 + .06 * rolling * rolling
  const shear = slipT * (compliant + slide * (slidingGrip - compliant) + .165 * draw)
  const vertical = slipY / 3.5
  const scale = 1 / Math.max(1, Math.hypot(shear / grip, vertical / .107) / normal)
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
  b.sx += 2.5 * arm * tangential * nx - turn * nz
  b.sz += 2.5 * arm * tangential * nz + turn * nx
  return speed
}
