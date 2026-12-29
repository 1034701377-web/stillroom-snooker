import test from 'node:test'
import assert from 'node:assert/strict'
import { guide, sightline } from '../src/game/aim.ts'
import { layout, arrange } from '../src/game/practice.ts'
import { HALF_LENGTH, RADIUS } from '../src/game/table.ts'
import type { Shot } from '../src/game/types.ts'
import { initialDirection, simulate } from '../src/physics/index.ts'

function thinCut(shot: Shot, length: number, cut: number) {
  const balls = layout('empty')
  Object.assign(balls[0], { x: -.8, z: 0 })
  const d = initialDirection(shot)
  return arrange(balls, 1, {
    x: -.8 + d.x * length - 2 * RADIUS * cut * d.z,
    z: d.z * length + 2 * RADIUS * cut * d.x
  })
}

test('thin contacts and misses match the first impulse under squirt, swerve and elevation', () => {
  let hits = 0, misses = 0
  for (const elevation of [.035, .22, .5]) for (const side of [-1, 0, 1])
    for (const length of [.22, 1.12]) for (const power of [.5, 1]) for (const cut of [-.98, 0, .98]) {
      const shot = { direction: { x: 1, z: 0 }, power, elevation, side, vertical: 0 }
      const balls = thinCut(shot, length, cut)
      assert.equal(guide(balls, initialDirection(shot)).object?.i, 1)
      const display = sightline(balls, shot)
      const sim = simulate(balls, shot)
      const first = sim.events.find(e => e.kind !== 'cloth')
      assert.ok(first)
      if (first.kind === 'ball') {
        ++hits
        assert.equal(display.object, balls[1])
        const sample = sim.frames.find(frame => frame.t >= first.t - 1e-9)!
        assert.ok(Math.hypot(sample.xyz[0] - display.end.x, sample.xyz[2] - display.end.z) < .00001)
        assert.ok(display.opacity > 0)
      } else {
        ++misses
        assert.equal(display.opacity, 0)
      }
      const path = display.path
      assert.ok(path.at(-1)!.at <= HALF_LENGTH)
      assert.ok(path.every((p, i) => !i || p.at > path[i - 1].at))
    }
  assert.ok(hits && misses)
})

test('a feather-weight straight aim stays legible while a distant object gets no cut prediction', () => {
  const shot = { direction: { x: 1, z: 0 }, power: .01, elevation: .035, side: 0, vertical: 0 }
  const near = sightline(thinCut(shot, .3, -.7), shot)
  assert.ok(near.cut < 0 && near.opacity === 1)
  assert.equal(near.path.length, 2)
  const far = sightline(thinCut(shot, 2.2, .7), shot)
  assert.equal(far.opacity, 0)
  assert.equal(far.path.at(-1)!.at, HALF_LENGTH)
})

test('sighting down a straight red clears its silhouette without drawing through another ball', () => {
  const balls = layout('straight')
  const shot = { direction: { x: 0, z: -1 }, power: .5, elevation: .035, side: 0, vertical: 0 }
  const eye = { x: 0, y: .152, z: balls[0].z + .438 }
  const top = sightline(balls, shot)
  const low = sightline(balls, shot, eye)
  assert.deepEqual(low.end, top.end)
  assert.equal(low.cut, top.cut)
  assert.deepEqual(low.path, top.path)
  const red = balls[1]
  const radius = Math.asin(RADIUS / Math.hypot(eye.z - red.z, eye.y - RADIUS))
  const angle = (z: number) => Math.atan2(eye.y - RADIUS, eye.z - z)
  assert.ok(angle(red.z) - angle(low.target!.z) > 1.5 * radius)
  const obstacle = { x: 0, z: red.z - .24 }
  const cutShort = sightline(arrange(balls, 21, obstacle), shot, eye)
  assert.ok(Math.abs(cutShort.target!.z - obstacle.z - 2 * RADIUS) < 1e-8)
  assert.deepEqual(cutShort.end, top.end)
  const fromBaulk = { x: -1.24, y: .155, z: 0 }
  const longShot = { ...shot, direction: { x: 1, z: 0 } }
  assert.equal(sightline(thinCut(longShot, 2.2, .7), longShot, fromBaulk).opacity, 0)
})
