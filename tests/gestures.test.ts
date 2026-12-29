import test from 'node:test'
import assert from 'node:assert/strict'
import { dragTurn, powerFromPercent, wheelEffect, wheelPixels } from '../src/ui/gestures.ts'

test('a wheel notch is signed, fractional, and independent of delta mode', () => {
  for (const sign of [-1, 1]) {
    assert.equal(wheelPixels(120 * sign, 0), 120 * sign)
    assert.equal(wheelPixels(3 * sign, 1), 120 * sign)
    assert.equal(wheelPixels(sign, 2), 79 * sign)
    assert.equal(wheelPixels(.25 * sign, 0), .25 * sign)
  }
  assert.equal(wheelPixels(NaN, 0), 0)
})

test('wheel travel is reversible down to fractions of a pixel and saturates at both ends', () => {
  let power = .5
  function step(deltaY: number, deltaMode = 0, shiftKey = false) {
    const change = wheelEffect({ deltaY, deltaMode, altKey: false, shiftKey }, 'cue')
    assert.ok(change?.kind === 'power')
    return power = powerFromPercent(power * 100 + change.percent)
  }
  assert.equal(step(120), .56)
  assert.equal(step(-3, 1, true), .5)
  assert.equal(step(-100), .45)
  assert.equal(step(100, 0, true), .5)
  for (let i = 0; i < 20; i++) step(.5)
  assert.equal(power, .505)
  for (let i = 0; i < 20; i++) step(-.5)
  assert.equal(power, .5)
  assert.equal(step(1, 2), .5395)
  assert.equal(step(-1200), 0)
  assert.equal(step(3000), 1)
})

test('switching to watch mode routes even Alt+wheel to the camera, never to the cue', () => {
  const event = { deltaY: -100, deltaMode: 0, altKey: true, shiftKey: false }
  assert.deepEqual(wheelEffect(event, 'cue'), { kind: 'lift', radians: .02 })
  assert.deepEqual(wheelEffect({ ...event, shiftKey: true }, 'cue'), { kind: 'lift', radians: .002 })
  assert.deepEqual(wheelEffect(event, 'camera'), { kind: 'zoom', factor: Math.exp(.1) })
  assert.equal(wheelEffect(event, 'ignore'), null)
  for (const deltaY of [0, Infinity, NaN]) assert.equal(wheelEffect({ ...event, deltaY }, 'cue'), null)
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
