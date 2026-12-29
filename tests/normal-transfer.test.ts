import assert from 'node:assert/strict'
import test from 'node:test'
import { RADIUS as R } from '../src/game/table.ts'
import { collide } from '../src/physics/contact.ts'
import { bodies } from '../src/physics/flight.ts'

function contact(degrees: number, incoming: number, spin: number) {
  const angle = degrees * Math.PI / 180
  const x = Math.cos(angle), z = Math.sin(angle)
  const [white, red] = bodies([0, 1].map(i => ({
    i, n: i, r: R, x: i * 2 * R * x, y: R, z: i * 2 * R * z, active: true
  })))
  white.vx = incoming
  white.sz = -spin * incoming
  collide(white, red)
  return { normal: x * red.vx + z * red.vz, white, red }
}

test('cut contacts pass the measured normal speed to a resting red', () => {
  // Absolute cut, incoming speed and red speed along the line of centres.
  // The last two values come from the displacements within the contact tick.
  // Vary the unobserved spin independently of the normal transfer.
  for (const [cut, speed, expected] of [
    [5, .53089, .52489], [5, 5.15294, 5.09477], [5, 8.17787, 8.08556],
    [12, 3.03213, 2.94351], [22, 5.15469, 4.74336], [32, 3.033, 2.55262],
    [45, 8.03499, 5.63869], [65, 2.98559, 1.25218], [82, 2.98564, .41238]
  ]) for (const sign of [-1, 1]) for (const spin of [-1, 0, 1]) {
    const { normal, white, red } = contact(sign * cut, speed, spin)
    assert.ok(Math.abs(normal - expected) < .003, `normal at ${cut} degrees, ${speed} m/s`)
    assert.ok(Math.abs(white.vx + red.vx - speed) + Math.abs(white.vz + red.vz) < 1e-11)
  }
})

test('the white leaves a thick, firm cut close to the measured bearing on either side', () => {
  // The short, fast approach leaves little forward roll. Bracket the
  // residual spin between a stun and ten percent of natural roll.
  for (const [cut, speed, bearing] of [[5, 5.15294, 79.589], [5, 8.17787, 79.507],
    [12, 5.15415, 75.884], [22, 5.15469, 66.910]]) {
    for (const sign of [-1, 1]) for (const spin of [0, .1]) {
      const { white } = contact(sign * cut, speed, spin)
      const angle = Math.atan2(white.vz, white.vx) * 180 / Math.PI
      assert.ok(Math.abs(angle + sign * bearing) < .65, `white at ${cut} degrees, ${speed} m/s`)
    }
  }
})
