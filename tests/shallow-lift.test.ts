import assert from 'node:assert/strict'
import test from 'node:test'
import { RADIUS as r } from '../src/game/table.ts'
import { simulate } from '../src/physics/index.ts'

const white = { i: 0, n: 0, x: -1.04, y: r, z: -.145, r, active: true }

// Empty bed, centre tip. Lift is the actual shaft angle in radians.
// Heights at 16.7 and 50.1 ms and travel at 200.4 ms are in metres.
const observations = [
  // power, elevation, h1, h3, travel
  [.75, .05502355, 0, 0, 1.1534695],
  [1, .05502355, .0042398, 0, 1.8466689],
  [.92, .10302355, .0059273, .0018852, 1.5901515],
  [.75, .20002355, .0076868, .0071637, 1.104397],
  [.67, .25502356, .0081183, .0084581, .9005332],
  [1, .31502355, .0165199, .033663, 1.6810518]
]

for (const [power, elevation, first, third, travel] of observations) {
  test('centre stroke at lift ' + elevation + ' and power ' + power, () => {
    for (const angle of [0, .12]) {
      const x = Math.cos(angle), z = Math.sin(angle)
      const { frames } = simulate([white], { direction: { x, z }, side: 0, vertical: 0, power, elevation })
      function at(t: number, j: number) {
        const i = frames.findIndex(f => f.t >= t)
        assert.ok(i > 0)
        const a = frames[i - 1], b = frames[i]
        return a.xyz[j] + (b.xyz[j] - a.xyz[j]) * (t - a.t) / (b.t - a.t)
      }
      assert.ok(Math.abs(at(.0167, 1) - r - first) < .00025)
      assert.ok(Math.abs(at(.0501, 1) - r - third) < .00025)
      assert.ok(Math.abs(at(.2004, 1) - r) < .00001)
      const dx = at(.2004, 0) - white.x, dz = at(.2004, 2) - white.z
      assert.ok(Math.abs(x * dx + z * dz - travel) < .005)
      assert.ok(Math.abs(x * dz - z * dx) < .000001)
    }
  })
}
