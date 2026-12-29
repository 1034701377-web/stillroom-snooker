import { facingWeight } from './geometry.ts'
import { bounce, clothRestitution, type Body } from './motion.ts'

/** Tangential impulse per unit of normal impulse in a sliding cut. */
export const BALL_FRICTION = .01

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
  const facing = pocket === undefined ? 0 : facingWeight(pocket, nx, nz, b.r)
  const rail = 1 - facing
  const grip = .146 * facing + .148 * rail, flex = (grip * speed) ** 2
  const along2 = travel * travel
  const slide = rail * along2 * along2 / (along2 * along2 + 4 * flex * flex)
  const square = .959 + support - .04 * speed / (2 + speed)
  const sliding = .923 + .038 * rolling
  const brush = .055 * facing + rail * (.006 + .024 * rolling)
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
