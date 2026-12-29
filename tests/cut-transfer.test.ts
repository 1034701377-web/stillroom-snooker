import assert from 'node:assert/strict'
import test from 'node:test'
import { RADIUS as R } from '../src/game/table.ts'
import { collide } from '../src/physics/contact.ts'
import { bodies } from '../src/physics/flight.ts'
import { previewShot } from '../src/physics/index.ts'

function ball(i: number, x: number, z: number) {
  return { i, n: i, x, y: R, z, r: R, active: true }
}

test('measured cuts separate with the observed red bearing and both launch speeds', () => {
  // Centre spacing along the shot is 180 mm. Read the instantaneous
  // velocities before cloth drag turns the white away from its tangent.
  for (const [cut, power, angle, red, white] of [
    [5, .15, 4.950, .525, .046], [5, .68, 4.521, 5.095, .409],
    [12, .48, 11.507, 2.944, .606], [32, .68, 31.429, 4.339, 2.689],
    [45, .31, 44.479, 1.054, 1.053], [65, .48, 64.429, 1.252, 2.693],
    [82, .48, 81.428, .412, 2.953]
  ]) for (const sign of [-1, 1]) {
    const dz = sign * 2 * R * Math.sin(cut * Math.PI / 180)
    const pair = [ball(0, -1.04, -.145), ball(1, -.86, -.145 + dz)]
    const shot = { direction: { x: 1, z: 0 }, power, vertical: 0, side: 0, elevation: .03502355 }
    const trace = previewShot(pair, shot, 1.8)
    assert.equal(trace.index, 1)
    assert.ok(trace.objectDirection)
    const bearing = Math.atan2(trace.objectDirection.z, trace.objectDirection.x) * 180 / Math.PI
    assert.ok(Math.abs(bearing - sign * angle) < .09, `red at ${sign * cut} degrees`)
    assert.ok(Math.abs(trace.objectSpeed - red) < .025, `red speed at ${cut} degrees`)
    assert.ok(Math.abs(trace.whiteSpeed - white) < .025, `white speed at ${cut} degrees`)
  }
})

test('outside spin can cancel or reverse throw without a jump at zero surface slip', () => {
  const result = (side: number) => {
    const [a, b] = bodies([ball(0, 0, 0), ball(1, 2 * R, 0)])
    a.vx = 2
    a.vz = .45
    a.sy = side
    collide(a, b)
    assert.ok(Math.abs(a.vz + b.vz - .45) < 1e-12)
    assert.ok(Math.abs(b.vz) < .011 * b.vx)
    return b.vz
  }
  assert.ok(result(0) > 0 && result(.9) < 0)
  assert.equal(result(.45), 0)
  for (const d of [-1e-7, 1e-7]) {
    const remaining = d - 7 * result(.45 - d)
    assert.ok(Math.abs(remaining) < 1e-12)
  }
})
