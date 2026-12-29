import test from 'node:test'
import assert from 'node:assert/strict'
import { dragTurn, wheelPixels } from '../src/ui/gestures.ts'

test('a wheel notch is signed, fractional, and independent of delta mode', () => {
  for (const sign of [-1, 1]) {
    assert.equal(wheelPixels(120 * sign, 0), 120 * sign)
    assert.equal(wheelPixels(3 * sign, 1), 120 * sign)
    assert.equal(wheelPixels(sign, 2), 120 * sign)
    assert.equal(wheelPixels(.25 * sign, 0), .25 * sign)
  }
  assert.equal(wheelPixels(NaN, 0), 0)
})

test('small aim corrections preserve sign and large sweeps accelerate independently of sampling', () => {
  for (const touch of [true, false]) {
    const turn = (dx: number, dt: number) => dragTurn(dx, dt, false, touch)
    assert.ok(turn(1, 16) < .0003)
    assert.ok(turn(50, 25) > .15)
    assert.equal(turn(10, 20), -turn(-10, 20))
    assert.ok(Math.abs(turn(10, 20) - 5 * turn(2, 4)) < 1e-9)
    assert.equal(dragTurn(20, 10, true, touch), .002)
  }
})
