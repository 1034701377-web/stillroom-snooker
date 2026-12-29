import { TIP_OFFSET } from '../game/table.ts'
import type { Point, Shot } from '../game/types.ts'
import { clothRestitution, hopGrip, slip, type Body, type Motion } from './motion.ts'

/** Nominal R*omega/speed per unit of follow. The cue tip's geometric reach
 * exceeds the effective lever once tip compression and slip are included. */
export const VERTICAL_SPIN_GAIN = 1
export const SIDE_SPIN_GAIN = 1.18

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
