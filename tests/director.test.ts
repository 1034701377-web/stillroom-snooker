import test from 'node:test'
import assert from 'node:assert/strict'
import { Foley } from '../src/audio/foley.ts'
import { firstAim } from '../src/game/aim.ts'
import { simulate } from '../src/physics/index.ts'
import { Director, heldTurn } from '../src/render/director.ts'
import type { Picture, View } from '../src/render/view.ts'
import { newFrame, settle, targets } from '../src/rules/index.ts'

test('delivery, pause, stand-up, delayed skip and short shots use the same impact clock', t => {
  let now = 1000, impacts = 0, finished = 0
  let draw!: FrameRequestCallback
  let picture!: Picture
  t.mock.method(performance, 'now', () => now)
  Object.assign(globalThis, {
    window: new EventTarget(), innerWidth: 1280,
    requestAnimationFrame(callback: FrameRequestCallback) { draw = callback; return 1 }
  })
  t.after(() => {
    for (const key of ['window', 'innerWidth', 'requestAnimationFrame']) Reflect.deleteProperty(globalThis, key)
  })
  function advance(ms: number) {
    now += ms
    draw(now)
    return picture
  }
  const view: View = {
    threeD: true, resize() {}, point: () => null, project: () => ({ x: 640, y: 360 }),
    draw(p) { picture = p }
  }
  const sound = new Foley()
  t.mock.method(sound, 'strike', () => impacts++)
  const director = new Director(view, sound, () => {})
  const before = newFrame()
  const shot = { direction: firstAim(before.balls, targets(before), true), power: .48, side: 0, vertical: 0, elevation: .035 }
  const sim = simulate(before.balls, shot)
  const stroke = { before, shot, sim, after: settle(before, shot, sim), elapsed: 1 }
  director.camera('cue')
  director.start(stroke, () => finished++)
  assert.ok(advance(180).pullback > .15)
  assert.ok(advance(74).pullback < .01)
  assert.equal(impacts, 0)
  assert.equal(advance(1).pullback, 0)
  assert.equal(impacts, 1)
  assert.ok(advance(40).pullback < 0)
  assert.ok(advance(99).shot)
  assert.equal(advance(1).shot, null)
  assert.equal(advance(19).pose.mode, 'cue')
  assert.equal(advance(1).pose.mode, 'table')
  assert.equal(picture.pose.follow, undefined)
  assert.equal(picture.pose.cue, before.balls[0])
  assert.notEqual(picture.balls[0].x, before.balls[0].x)
  director.pause(true)
  advance(3000)
  director.pause(false)
  advance(639)
  assert.equal(director.canSkip, false)
  advance(1)
  assert.equal(director.canSkip, true)
  advance(Math.ceil(sim.duration * 1000) - 800)
  assert.equal(director.canSkip, false)
  assert.equal(director.moving, false)
  assert.equal(impacts, 1)
  assert.equal(finished, 1)

  director.camera('cue')
  director.start({ ...stroke, sim: { ...sim, duration: .12 } }, () => finished++, true)
  advance(74)
  assert.equal(impacts, 1)
  advance(1)
  assert.equal(impacts, 2)
  advance(120)
  assert.equal(director.mode, 'table')
  assert.equal(director.moving, false)
  assert.equal(director.canSkip, false)
  assert.equal(finished, 2)
})

test('held aim leaves taps alone, accelerates smoothly and clamps to precision speed', () => {
  for (const cue of [false, true]) {
    const turn = (time: number) => heldTurn(time, cue, false)
    const speed = (time: number) => (turn(time + .00001) - turn(time)) / .00001
    assert.equal(turn(.08), 0)
    assert.ok(Math.abs(speed(.08) - (cue ? .005 : .096)) < .00001)
    assert.ok(speed(.15) < speed(.35) && speed(.35) < speed(.60))
    assert.ok(Math.abs(speed(1.12) - (cue ? .557 : 1.616)) < .00001)
    assert.ok(heldTurn(1.08, cue, true) < .007)
    if (cue) assert.ok(turn(.2) < .0011, 'short adjustments stay within the potting margin')
    for (const hz of [24, 60, 90, 144]) {
      let delta = 0
      for (let i = 1; i <= hz; ++i) delta += turn(i / hz) - turn((i - 1) / hz)
      assert.ok(Math.abs(delta - turn(1)) < 1e-10)
    }
  }
})
