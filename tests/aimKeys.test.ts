import test from 'node:test'
import assert from 'node:assert/strict'
import { AimKeys, controlKey, turnMotion } from '../src/ui/aimKeys.ts'

function hold(key: string, ms: number, hz: number, cue = true, fine = false) {
  const keys = new AimKeys()
  let total = keys.change(key, true, fine, cue, 0)
  for (let t = 1000 / hz; t < ms; t += 1000 / hz) total += keys.advance(t)
  total += keys.change(key, false, fine, cue, ms)
  for (let t = 0; t < 250; t += 1000 / hz) total += keys.advance(ms + t)
  total += keys.advance(ms + 250)
  assert.equal(keys.active, false)
  assert.equal(keys.advance(ms + 1000), 0)
  return total
}

test('a tap, its release and a held Shift adjustment keep the full detail of the sight', () => {
  const keys = new AimKeys()
  keys.change('a', true, false, true, 0)
  assert.equal(keys.motion, 'fine')
  keys.change('a', false, false, true, 44)
  assert.equal(keys.motion, 'fine')
  keys.advance(144)
  assert.equal(keys.motion, undefined)
  keys.change('d', true, false, true, 200)
  keys.advance(320)
  assert.equal(keys.motion, 'sweep')
  keys.change('shift', true, true, true, 400)
  keys.advance(1260)
  assert.equal(keys.motion, 'fine')
})

test('nudge, short adjustment and continuous sweep agree from 24 to 240 Hz', () => {
  for (const cue of [false, true]) for (const ms of [0, 12, 22, 50, 82, 155, 215, 430, 1200]) {
    const reference = hold('a', ms, 60, cue)
    assert.ok(reference > 0)
    for (const hz of [24, 30, 60, 90, 120, 144, 240]) {
      assert.ok(Math.abs(hold('arrowleft', ms, hz, cue) - reference) < 1e-12)
      assert.ok(Math.abs(hold('d', ms, hz, cue) + reference) < 1e-12)
      assert.ok(Math.abs(hold('arrowright', ms, hz, cue) + reference) < 1e-12)
    }
  }
  assert.ok(hold('a', 0, 60) < .0003)
  assert.ok(hold('a', 0, 60, true, true) < .0001)
  const small = [20, 35, 50, 75, 100, 150, 180, 240].map(t => hold('a', t, 60))
  assert.ok(small.every((v, i) => !i || v > small[i - 1]))
  assert.ok(small[2] > .0015 && small[2] < .003)
  assert.ok(small[5] > .015 && small[5] < .021)
  assert.ok(hold('a', 1000, 60) > .43 && hold('a', 1000, 60) < .5)
  assert.ok(hold('a', 1000, 60, false) > hold('a', 1000, 60))
  assert.ok(hold('a', 1000, 60, true, true) < .007)
})

test('key repeat, alias release, conflict, reversal and blur cannot leak momentum', () => {
  const keys = new AimKeys()
  keys.change('d', true, false, true, 0)
  assert.equal(keys.change('d', true, false, true, 35), 0)
  assert.ok(keys.change('arrowright', true, false, true, 131) < 0)
  assert.ok(keys.change('d', false, false, true, 172) < 0)
  assert.ok(keys.change('a', true, false, true, 273) < 0)
  assert.equal(keys.advance(480), 0)
  assert.equal(keys.change('arrowright', false, false, true, 481), 0)
  assert.ok(keys.advance(720) > 0)
  assert.equal(keys.advance(715), 0)
  keys.change('a', false, false, true, 726)
  assert.ok(keys.active)
  assert.ok(keys.change('d', true, false, true, 726) < 0)
  assert.equal(keys.advance(736), 0)
  keys.cancel()
  assert.equal(keys.advance(900), 0)
  assert.equal(keys.change('d', false, false, true, 999), 0)
})

test('holding A while getting down and standing up preserves acceleration without a jump', () => {
  const keys = new AimKeys()
  keys.change('a', true, false, false, 100)
  assert.ok(keys.stance(true, 600) > .19)
  assert.equal(keys.advance(600), 0)
  assert.ok(Math.abs(keys.advance(700) - .0492) < 1e-12)
  assert.equal(keys.stance(false, 700), 0)
  assert.ok(Math.abs(keys.advance(800) - .0492 * 1.24) < 1e-12)
  keys.change('a', false, false, false, 800)
  assert.ok(keys.stance(true, 860) > 0)
  assert.ok(keys.advance(1100) > 0)
  assert.equal(keys.active, false)
})

test('Shift brakes a fast turn, and the fine key has no run-on', () => {
  const keys = new AimKeys()
  keys.change('a', true, false, true, 20)
  keys.change('shift', true, true, true, 620)
  assert.ok(keys.advance(670) < .0002)
  keys.change('a', false, true, true, 760)
  assert.equal(keys.active, false)
  assert.equal(keys.advance(940), 0)
  for (let i = 1; i <= 500; i++) {
    const v = turnMotion(i / 1000, true, false).speed
    const prev = turnMotion((i - 1) / 1000, true, false).speed
    assert.ok(v >= prev && v - prev < .005)
  }
  assert.equal(controlKey({ code: 'KeyA', key: 'Process' } as KeyboardEvent), 'a')
  assert.equal(controlKey({ code: 'ArrowRight', key: 'ArrowRight' } as KeyboardEvent), 'arrowright')
})
