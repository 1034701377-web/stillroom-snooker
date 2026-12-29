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

test('a short stroke cannot claim a hit, and distant reds get no contact marks', () => {
  const shot = { direction: { x: 1, z: 0 }, power: .04, elevation: .035, side: 0, vertical: 0 }
  const near = sightline(thinCut(shot, .3, -.7), shot)
  assert.equal(near.object, undefined)
  assert.equal(near.after, undefined)
  assert.ok(near.path.length === 2 && near.distance > 0 && near.distance < .24)
  const firm = { ...shot, power: .5 }
  const far = sightline(thinCut(firm, 2.2, .7), firm)
  assert.equal(far.opacity, 0)
  assert.equal(far.after, undefined)
  assert.equal(far.path.at(-1)!.at, HALF_LENGTH)
  // The target centre is beyond half a table even when the two spheres
  // would touch just before the forward end of the band.
  assert.equal(sightline(thinCut(firm, HALF_LENGTH + .01, .4), firm).after, undefined)
})

const neutral = { direction: { x: 1, z: 0 }, power: .5, elevation: .035, side: 0, vertical: 0 }
const gap = (a: { x: number, z: number }, b: { x: number, z: number }) => Math.hypot(a.x - b.x, a.z - b.z)

test('the two contact marks touch, the object fan and white travel diverge and a miss has neither', () => {
  const view = (cut: number) => sightline(thinCut(neutral, .52, cut), neutral)
  const full = view(0)
  assert.ok(full.after && !full.after.leave.length)
  for (const sign of [-1, 1]) {
    for (const cut of [.18, .37, .5, .84, .965]) {
      const shot = view(sign * cut)
      const { end, object, after } = shot
      assert.ok(after && object)
      assert.ok(Math.abs(gap(end, object) - 2 * RADIUS) < 1e-8)
      const { leave, sector } = after
      assert.ok(Math.abs(gap(leave[0], end) - RADIUS) < .00005)
      assert.ok(leave.length > 1 && leave.every((p, i) => !i || p.at > leave[i - 1].at))
      assert.ok(Math.sign(leave.at(-1)!.z) === -sign)
      assert.ok(sector.length > 2 && sector.every(p => gap(object, p) <= after.radius + 1e-9))
      assert.ok(Math.sign(sector[(sector.length - 1) / 2].z - object.z) === sign)
      assert.ok(shot.distance + leave.at(-1)!.at <= HALF_LENGTH)
    }
  }
  assert.equal(view(1.001).after, undefined)
  assert.ok(view(.84).after!.radius > view(.965).after!.radius)
  assert.ok(view(.18).after!.leave.at(-1)!.at < view(.5).after!.leave.at(-1)!.at)
})

test('direction previews stop at obstructions and do not alter the position', () => {
  const balls = layout('straight')
  const shot = { ...neutral, direction: { x: 0, z: -1 } }
  const red = balls[1]
  const blocker = { x: red.x, z: red.z - .24 }
  const obstructed = arrange(balls, 21, blocker)
  const saved = structuredClone(obstructed)
  const clear = sightline(balls, shot)
  const short = sightline(obstructed, shot)
  assert.ok(short.after && clear.after)
  assert.deepEqual(short.end, clear.end)
  assert.ok(short.after.radius < clear.after.radius)
  assert.ok(Math.abs(short.after.radius - (.24 - 2 * RADIUS)) < 1e-8)
  assert.deepEqual(obstructed, saved)
  const cut = thinCut(neutral, .52, -.5)
  const { end, after } = sightline(cut, neutral)
  const other = after!.leave.at(-1)!
  const block = { x: (other.x + end.x) / 2, z: (other.z + end.z) / 2 }
  const stopped = sightline(arrange(cut, 21, block), neutral).after!.leave
  assert.ok(stopped.at(-1)!.at < other.at * .7)
  assert.ok(stopped.every(p => gap(p, block) >= 2 * RADIUS - 1e-5))
})

test('when the tip and power change, each point of the white exit follows the played stroke', () => {
  const endpoints: number[] = []
  for (const power of [.3, .5, .82]) for (const vertical of [-.85, 0, .85]) {
    const shot = { ...neutral, power, vertical }
    const balls = thinCut(shot, .52, -.5)
    const preview = sightline(balls, shot)
    const samples = simulate(balls, shot)
    const hit = samples.events.find(e => e.kind === 'ball')!
    assert.ok(hit && preview.after?.leave.length)
    const frames = samples.frames.filter(f => f.t >= hit.t - 1e-7)
    for (const p of preview.after.leave) {
      let closest = Infinity
      for (let j = 1; j < frames.length; j++) {
        const a = frames[j - 1].xyz, b = frames[j].xyz
        const dx = b[0] - a[0], dz = b[2] - a[2]
        const t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.z - a[2]) * dz) / (dx * dx + dz * dz || 1)))
        closest = Math.min(closest, Math.hypot(p.x - a[0] - dx * t, p.z - a[2] - dz * t))
      }
      assert.ok(closest < .00035, String(closest))
    }
    endpoints.push(preview.after.leave.at(-1)!.x)
  }
  assert.ok(endpoints[5] - endpoints[3] > .22)
})
