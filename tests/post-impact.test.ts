import assert from 'node:assert/strict'
import test from 'node:test'
import { RADIUS as r } from '../src/game/table.ts'
import { collide } from '../src/physics/contact.ts'
import { bounce, kick, type Body } from '../src/physics/motion.ts'
import { bodies } from '../src/physics/flight.ts'

function pair(h: number, dz: number, vx: number, vy: number) {
  const dx = Math.sqrt((2 * r) ** 2 - h ** 2 - dz ** 2)
  const [a, b] = bodies([0, 1].map(i => ({
    i, n: i, x: i * dx, y: i ? r : r + h, z: i * dz, r, active: true
  })))
  a.vx = vx
  a.vy = vy
  return [a, b]
}

function energy(b: Body) {
  return b.vx ** 2 + b.vy ** 2 + b.vz ** 2 + .4 * (b.sx ** 2 + b.sy ** 2 + b.sz ** 2)
}

test('an airborne cut gives the lower ball its own cloth impulse and keeps the measured curvature', () => {
  // Contact height, cut offset, incoming X/Y, white X/Z/Y and red X/Z/Y, in m and m/s.
  // The measured intervals straddle first contact. Bound unobserved spin independently.
  for (const [h, dz, vx, vy, wx, wz, wy, rx, rz, ry] of [
    [.029794, 0, 8.5397, .3326, 2.9094, 0, 4.1308, 4.8896, 0, 1.1394],
    [.018238, .018, 8.7932, -.4601, 1.9707, -2.6032, 2.2127, 6.3372, 2.4132, .8018],
    [.017721, .043, 3.7774, .5011, 3.0344, -1.2802, 1.0291, .7038, 1.2113, 0]
  ]) for (const sign of [-1, 1]) for (const spin of [0, -.16]) for (const reverse of [true, false]) {
    const [a, b] = pair(h, sign * dz, vx, vy)
    a.sz = spin * vx
    const before = energy(a) + energy(b)
    if (reverse) collide(b, a)
    else collide(a, b)
    assert.ok(energy(a) + energy(b) <= before + 1e-10)
    assert.ok(Math.hypot(a.vx - wx, a.vz - sign * wz, a.vy - wy) < .06)
    assert.ok(Math.hypot(b.vx - rx, b.vz - sign * rz, b.vy - ry) < .055)
    for (const ball of [a, b]) {
      const v = ball.vy
      kick(ball, 1 / 240)
      assert.ok(Math.abs(v - ball.vy - (v ? 19 / 240 : 0)) < 1e-10)
    }
    bounce(a, 2)
    assert.ok(Math.abs(a.vy - .6) < 1e-10)
    bounce(a, .6)
    assert.equal(a.vy, 0)
  }
})

test('a steep descent onto the crown retains the backed response', () => {
  // First contact of a 5.65 m/s, 60 degree jump at 890 mm spacing.
  const [a, b] = pair(.02956829, 0, 2.017857, -1.979464)
  collide(a, b)
  assert.equal(b.vy, 0)
  assert.ok(a.vx < 0 && a.vy < 0)
  const v = a.vy
  kick(a, 1 / 240)
  assert.ok(Math.abs(v - a.vy - 9.81 / 240) < 1e-10)
})

test('a small change of descent cannot switch abruptly between a cut and a supported crown', () => {
  let prior: number[] | undefined
  for (let i = 310; i <= 520; i++) {
    const [a, b] = pair(.024, 0, 5, -5 * i / 1000)
    const before = energy(a)
    collide(a, b)
    assert.ok(energy(a) + energy(b) <= before + 1e-10)
    const speeds = [a.vx, a.vy, b.vx, b.vy]
    if (prior) assert.ok(Math.hypot(...prior.map((v, j) => v - speeds[j])) < .025)
    prior = speeds
  }
})

test('a red rebounding immediately under the white can make a second contact in the same flight', () => {
  const [a, b] = pair(.04738423, 0, 8.0938, .2537)
  const closing = () => (a.vx - b.vx) * (b.x - a.x) + (a.vy - b.vy) * (b.y - a.y)
  collide(a, b)
  assert.ok(b.vy > 0 && closing() > 0)
  const energyAtRecontact = energy(a) + energy(b)
  collide(a, b)
  assert.ok(closing() <= 1e-10 && energy(a) + energy(b) < energyAtRecontact)
  const v = a.vy
  kick(a, 1 / 240)
  assert.ok(Math.abs(v - a.vy - 19 / 240) < 1e-10)
})
