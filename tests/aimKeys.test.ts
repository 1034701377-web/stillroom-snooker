import test from 'node:test'
import assert from 'node:assert/strict'
import { AimKeys, controlKey, turnMotion } from '../src/ui/aimKeys.ts'

function near(actual: number, expected: number, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected} ± ${tolerance}`)
}

test('a short correction stays sharp through release on either side of 55 ms', () => {
  for (const ms of [54, 55, 80]) {
    const keys = new AimKeys()
    keys.change('a', true, false, true, 0)
    keys.advance(ms)
    assert.equal(keys.motion, 'fine')
    keys.change('a', false, false, true, ms)
    keys.advance(ms + 65)
    assert.equal(keys.motion, 'fine')
  }
})

function hold(key: string, ms: number, hz: number, cue = true, fine = false) {
  const keys = new AimKeys()
  const step = hz ? 1000 / hz : Infinity
  let total = keys.change(key, true, fine, cue, 0)
  for (let t = step; t < ms; t += step) total += keys.advance(t)
  total += keys.change(key, false, fine, cue, ms)
  for (let t = step; t < 550; t += step) total += keys.advance(ms + t)
  total += keys.advance(ms + 550)
  assert.equal(keys.active, false)
  assert.equal(keys.advance(ms + 1000), 0)
  return total
}

test('a tap, its release and a held Shift adjustment keep the full detail of the sight', () => {
  const keys = new AimKeys()
  assert.equal(keys.change('a', true, false, true, 0), .00022)
  assert.equal(keys.motion, 'fine')
  keys.change('a', false, false, true, 44)
  assert.equal(keys.motion, 'fine')
  assert.ok(keys.advance(144) > 0)
  assert.equal(keys.motion, undefined)
  keys.change('d', true, false, true, 200)
  keys.advance(320)
  assert.equal(keys.motion, 'sweep')
  keys.change('shift', true, true, true, 400)
  keys.advance(1260)
  assert.equal(keys.motion, 'fine')
})

test('nudge, short adjustment and sweep agree at 8–240 Hz and with no intervening frames', () => {
  const durations = [0, 12, 22, 50, 82, 155, 188.5, 215, 430, 1200, 14000]
  for (const cue of [false, true]) for (const ms of durations) {
    const reference = hold('a', ms, 0, cue)
    const fine = hold('a', ms, 0, cue, true)
    assert.ok(reference > 0)
    for (const hz of [8, 24, 30, 60, 90, 120, 144, 240]) {
      near(hold('arrowleft', ms, hz, cue), reference)
      near(hold('d', ms, hz, cue), -reference)
      near(hold('arrowright', ms, hz, cue), -reference)
      near(hold('a', ms, hz, cue, true), fine)
    }
  }
  assert.equal(hold('a', 0, 60), .00022)
  assert.equal(hold('a', 0, 60, false), .00029)
  assert.equal(hold('a', 0, 60, true, true), .000075)
  const small = [20, 35, 50, 75, 100, 150, 180, 240].map(t => hold('a', t, 60))
  assert.ok(small.every((v, i) => !i || v > small[i - 1]))
  assert.ok(small[2] > .0015 && small[2] < .003)
  assert.ok(small[5] > .015 && small[5] < .021)
  assert.ok(hold('a', 1000, 60) > .43 && hold('a', 1000, 60) < .5)
  near(hold('a', 14000, 8) - hold('a', 1000, 0), 13 * .492)
  assert.ok(hold('a', 1000, 60, false) > hold('a', 1000, 60))
  assert.ok(hold('a', 1000, 60, true, true) < .007)
})

test('a tap and a sweep have distinct travel before and after keyup', () => {
  // Rounded measurements in radians. Normalize the observed step count
  // to 60 Hz, independent of how long the software renderer took to draw.
  for (const [steps, held, coast, tolerance, movingAt, stoppedBy] of [
    [2, .0002, .0004, .00012, 30, 85],
    [5, .0023, .0041, .0004, 140, 210],
    [9, .0096, .0100, .0015, 200, 280],
    [14, .034, .080, .004, 370, 520],
    [20, .076, .087, .004, 400, 520],
    [30, .155, .090, .005, 400, 520],
    [46, .286, .090, .006, 400, 520]
  ]) {
    const keys = new AimKeys(), ms = steps * 1000 / 60
    const press = keys.change('a', true, false, true, 0)
    near(press + keys.change('a', false, false, true, ms), held, tolerance)
    const early = keys.advance(ms + movingAt)
    assert.ok(early > 0 && keys.active)
    const late = keys.advance(ms + stoppedBy)
    assert.ok(late > 0 && !keys.active)
    near(early + late, coast, tolerance)
  }
  // Small standing adjustments have the same gain apart from the nudge.
  near(hold('a', 100, 60, false) - hold('a', 100, 60), .00029 - .00022)
})

test('the sweep builds continuously in both speed and eventual stopping angle', () => {
  for (const cue of [true, false]) {
    let previous = 0, lastStop = hold('a', 0, 0, cue), lastGain = 0
    for (let ms = 1; ms <= 500; ms++) {
      const t = ms / 1000, speed = turnMotion(t, cue, false).speed
      assert.ok(speed >= previous && speed - previous < .005)
      const before = turnMotion(t - 1e-6, cue, false).angle
      const after = turnMotion(t + 1e-6, cue, false).angle
      near((after - before) / 2e-6, speed, 1e-8)
      const stop = hold('a', ms, 0, cue), gain = stop - lastStop
      assert.ok(gain >= 0 && gain < .0025, `jump at ${ms} ms`)
      assert.ok(Math.abs(gain - lastGain) < .00015, `abrupt change in sensitivity at ${ms} ms`)
      previous = speed
      lastStop = stop
      lastGain = gain
    }
  }
})

test('release starts at the incoming speed and never speeds up or rolls back', () => {
  for (const ms of [33, 80, 150, 175, 200, 230, 500]) {
    const keys = new AimKeys()
    keys.change('a', true, false, true, 0)
    keys.change('a', false, false, true, ms)
    let previous = turnMotion(ms / 1000, true, false).speed / 1000
    for (let t = 1; t <= 550; t++) {
      const step = keys.advance(ms + t)
      if (t === 1) assert.ok(step > .98 * previous)
      assert.ok(step >= 0 && step <= previous + 1e-12)
      previous = step
    }
    assert.equal(keys.active, false)
  }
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
  near(keys.advance(700), .0492)
  assert.equal(keys.stance(false, 700), 0)
  near(keys.advance(800), .0492 * 1.24)
  keys.change('a', false, false, false, 800)
  const early = keys.stance(true, 860)
  assert.ok(early > 0)
  assert.equal(keys.advance(860), 0)
  const tail = keys.advance(1350)
  assert.ok(tail > 0)
  near(early + tail, .09 * 1.24, .004)
  assert.equal(keys.active, false)
})

test('a reversal or Shift consumes only the coast up to the event, even between frames', () => {
  for (const key of ['d', 'shift']) {
    const keys = new AimKeys(), uninterrupted = new AimKeys()
    for (const turn of [keys, uninterrupted]) {
      turn.change('a', true, false, true, 0)
      turn.change('a', false, false, true, 500)
    }
    const pending = uninterrupted.advance(590)
    near(pending, .041, .002)
    near(pending + uninterrupted.advance(700), .076, .003)
    near(keys.change(key, true, key === 'shift', true, 590), pending - (key === 'd' ? .00022 : 0))
    assert.equal(keys.advance(580), 0)
    assert.equal(keys.advance(600), 0)
    if (key === 'd') {
      near(keys.advance(680), -turnMotion(.09, true, false).angle)
      keys.change('a', true, false, true, 680)
      assert.equal(keys.active, false)
      assert.equal(keys.advance(750), 0)
      keys.change('a', false, false, true, 750)
      keys.change('d', false, false, true, 750)
    }
    assert.equal(keys.active, false)
    assert.equal(keys.advance(1200), 0)
  }
})

test('Shift brakes a fast turn, and the fine key has no run-on', () => {
  const keys = new AimKeys()
  keys.change('a', true, false, true, 20)
  keys.change('shift', true, true, true, 620)
  const fine = keys.advance(670)
  assert.ok(fine > 0 && fine < .0002)
  keys.change('a', false, true, true, 760)
  assert.equal(keys.active, false)
  assert.equal(keys.advance(940), 0)
  assert.equal(controlKey({ code: 'KeyA', key: 'Process' } as KeyboardEvent), 'a')
  assert.equal(controlKey({ code: 'ArrowRight', key: 'ArrowRight' } as KeyboardEvent), 'arrowright')
})
