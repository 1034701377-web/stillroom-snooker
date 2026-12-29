import assert from 'node:assert/strict'
import test from 'node:test'
import { RADIUS as r } from '../src/game/table.ts'
import { simulate } from '../src/physics/index.ts'

// Empty-bed observations before the first cushion. Distances are measured
// from the white along and across the player's line, in metres.
const white = { i: 0, n: 0, x: -1.04, y: r, z: -.145, r, active: true }
const trials = [
  // power, side, vertical, actual elevation, seconds, along, across
  [.10, .5, 0, .09501677, 1.0855, .3318248, -.0051644],
  [.18, -.8, -.6, .1092961, 1.0855, .4809435, .0132062],
  [.30, 1, 0, .03501359, .501, .5958618, -.0295825],
  [.50, .5, 0, .03502106, .501, 1.3197077, -.0395811],
  [.50, 0, .5, .02310195, .501, 1.408808, 0],
  [.50, 0, -.5, .0469352, .501, 1.3062222, 0],
  [.50, 0, 1, .01117378, .501, 1.5637693, 0],
  [.50, 0, -1, .05883354, .501, 1.2566812, 0],
  [.68, .8, .6, .02071296, .2004, .936944, -.0352927],
  [.86, -.8, -.6, .04930707, .2004, 1.3875429, .0672491]
]

for (const [power, side, vertical, elevation, t, along, across] of trials) {
  test(`empty bed at power ${power} with tip (${side}, ${vertical})`, () => {
    const { frames, events } = simulate([white], { direction: { x: 1, z: 0 }, power, side, vertical, elevation })
    assert.ok(!events.some(e => e.kind !== 'cloth' && e.t <= t))
    const i = frames.findIndex(f => f.t >= t)
    assert.ok(i > 0)
    const a = frames[i - 1], b = frames[i], w = (t - a.t) / (b.t - a.t)
    const at = (j: number) => a.xyz[j] + w * (b.xyz[j] - a.xyz[j])
    assert.ok(Math.abs(at(0) - white.x - along) < .009)
    assert.ok(Math.abs(at(2) - white.z - across) < .0015)
  })
}
