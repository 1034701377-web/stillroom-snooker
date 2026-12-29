import test from 'node:test'
import assert from 'node:assert/strict'
import { addressShot, normalLift, shaftDirection } from '../src/game/bridge.ts'
import { heading } from '../src/game/aim.ts'
import { arrange, layout } from '../src/game/practice.ts'
import { HALF_LENGTH } from '../src/game/table.ts'

const aim = { direction: { x: 1, z: 0 }, power: .5, elevation: 0, side: 0, vertical: 0 }

function empty(x = 0) {
  const balls = layout('empty')
  Object.assign(balls[0], { x, z: 0 })
  return balls
}

function close(actual: number, expected: number, tolerance = 1e-5) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected}`)
}

test('a blocked shaft moves the contact first and preserves the requested aiming line', () => {
  const far = arrange(empty(), 1, { x: -.6, z: 0 })
  const high = addressShot(far, aim)
  assert.equal(high.elevation, normalLift)
  close(high.vertical, (.03625 - .6 * Math.sin(normalLift)) / .01575)
  const balls = arrange(far, 2, { x: -.228288, z: 0 })
  const before = structuredClone(balls)
  for (const [extra, vertical, pitch] of [[0, .99849, .090025], [.024, .99952, .089953],
    [.096, .40790, .131024], [.2, 0, .235024]]) {
    const actual = addressShot(balls, aim, extra)
    close(actual.elevation, pitch)
    close(actual.vertical, vertical, .00002)
    assert.equal(actual.direction, aim.direction)
    assert.equal(actual.power, aim.power)
  }
  assert.deepEqual(balls, before)
  assert.equal(aim.vertical, 0)
  const open = addressShot(balls, { ...aim, direction: heading(Math.PI) })
  assert.equal(open.vertical, 0)
  assert.equal(open.elevation, normalLift)
})

test('raising the butt frees the chosen strike when playing off a cushion', () => {
  const balls = empty(-HALF_LENGTH + .16103558)
  for (const [extra, vertical, angle] of [[0, .99990, .049528], [.024, .90375, .059024],
    [.096, .16057, .131024], [.18, 0, .215024]]) {
    const shot = addressShot(balls, aim, extra)
    close(shot.vertical, vertical, .00002)
    close(shot.elevation, angle)
  }
  const screw = { ...aim, vertical: -1 }
  assert.ok(addressShot(balls, screw).vertical > 0)
  assert.equal(addressShot(balls, screw, .35).vertical, -1)
  assert.equal(screw.vertical, -1)
})

test('side pivots about the bridge and the closest clearance follows the shaft on both hands', () => {
  const balls = arrange(empty(), 1, { x: -.228288, z: 0 })
  for (const sign of [-1, 1]) {
    const direction = heading(.1 * sign)
    for (const [side, pitch] of [[-.6, .040301], [0, .054805], [.6, .086685]]) {
      const shot = addressShot(balls, { ...aim, direction, side: side * sign })
      const shaft = shaftDirection(direction, shot.side, shot.elevation)
      close(shot.elevation, pitch)
      close(Math.hypot(shaft.x, shaft.z), 1)
      assert.ok(Math.hypot(shot.side, shot.vertical) <= 1 + 1e-10)
      assert.equal(shot.direction, direction)
      if (side) assert.equal(Math.sign(shaft.z - direction.z), Math.sign(shot.side))
    }
  }
})
