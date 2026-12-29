import assert from 'node:assert/strict'
import test from 'node:test'
import { sightline } from '../src/game/aim.ts'
import { RADIUS as r } from '../src/game/table.ts'
import { strike } from '../src/physics/delivery.ts'
import { bodies } from '../src/physics/flight.ts'
import { simulate } from '../src/physics/index.ts'

const cue = { i: 0, n: 0, x: -1.04, z: -.145, y: r, r, active: true }
const direction = { x: 1, z: 0 }

test('lifting a centre or near-centre stroke through the shallow arc slows and raises the launch', () => {
  for (const power of [.27, .55, .89, 1]) {
    for (const [side, vertical] of [[0, 0], [.005, -.005], [.04, .04], [.11, -.11]]) {
      const white = bodies([cue])[0]
      let downTable = Infinity, up = 0
      for (let k = 0; k <= 60; k++) {
        const elevation = Math.atan2(.023125 - .6 * r * vertical, .66) + .275 + k * .001
        strike(white, { direction, side, vertical, power, elevation })
        assert.ok(white.vx < downTable && white.vy >= up)
        downTable = white.vx
        up = white.vy
      }
    }
  }
})

test('the release impulse leaves more forward speed on a harder stroke', () => {
  for (const elevation of [.35, .58, Math.PI / 4, Math.PI / 3]) {
    const white = bodies([cue])[0]
    let speed = 0
    for (let n = 50; n <= 300; n++) {
      strike(white, { direction, side: 0, vertical: 0, power: n / 1000, elevation })
      assert.ok(white.vx > speed)
      speed = white.vx
    }
  }
})

test('measured near-centre arcs at 50.1 ms', () => {
  for (const [power, elevation, side, vertical, expected] of [
    [.95, .35114273, .005, -.005, .0346167],
    [.95, .35090438, .005, .005, .0347036],
    [.89, .32802353, 0, 0, .027556],
    [.89, .34597671, .04, -.04, .0291632],
    [.89, .64597652, .04, -.04, .0607845],
    [.89, .79302353, 0, 0, .0744205]
  ]) {
    const { frames } = simulate([cue], { direction, power, elevation, side, vertical })
    const i = frames.findIndex(f => f.t >= .0501)
    const a = frames[i - 1], b = frames[i]
    const h = a.xyz[1] - r + (b.xyz[1] - a.xyz[1]) * (.0501 - a.t) / (b.t - a.t)
    assert.ok(Math.abs(h - expected) < .0005)
  }
})

test('guide and first passage agree on low contacts, thin contacts and clearances', () => {
  // Measured first-contact height in metres. A negative value means the first pass cleared.
  for (const [power, elevation, side, vertical, dx, dz, height] of [
    [.95, .69502358, 0, 0, .118, 0, .022503],
    [1, .51002356, 0, 0, .264, 0, .042634],
    [.95, .3047852, .01, .01, .16, .042, .015025],
    [.95, .36778519, .01, .01, .52, 0, .038258],
    [.95, .36778519, .01, .01, .52, .042, -1]
  ]) {
    const balls = [cue, { ...cue, i: 1, n: 1, x: cue.x + dx, z: cue.z + dz }]
    const shot = { direction, power, elevation, side, vertical }
    const sim = simulate(balls, shot)
    const first = sim.events.find(e => e.kind === 'ball' || e.kind === 'cushion')
    assert.equal(first?.kind, height < 0 ? 'cushion' : 'ball')
    assert.equal(!!sightline(balls, shot).object, height >= 0)
    assert.deepEqual(sim.outOfBounds, [])
    assert.equal(sim.cueStrikes, 1)
    if (height >= 0) {
      const frame = sim.frames.find(f => Math.abs(f.t - first!.t) < 1e-8)
      assert.ok(frame && Math.abs(frame.xyz[1] - r - height) < .001)
    }
  }
})
