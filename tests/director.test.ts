import test from 'node:test'
import assert from 'node:assert/strict'
import { Foley } from '../src/audio/foley.ts'
import { openingShot } from '../src/game/session.ts'
import { LayoutEditor } from '../src/game/practice.ts'
import { cueSpeed } from '../src/physics/delivery.ts'
import { simulate } from '../src/physics/index.ts'
import { Director } from '../src/render/director.ts'
import { contactMs, cueMotion, deliveryMs, drawGap, drawMs, holdMs, riseMs, standMs } from '../src/render/stroke.ts'
import type { Picture, View } from '../src/render/view.ts'
import { newFrame, settle } from '../src/rules/index.ts'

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
  const shot = { ...openingShot('practice', before, null), power: .48 }
  const sim = simulate(before.balls, shot)
  const stroke = { before, shot, sim, after: settle(before, shot, sim), elapsed: 1 }
  director.camera('cue')
  director.start(stroke, () => finished++)
  assert.equal(advance(drawMs).pullback, drawGap(shot.power))
  assert.equal(advance(holdMs).pullback, drawGap(shot.power))
  assert.ok(advance(deliveryMs - 1).pullback < .01)
  assert.equal(impacts, 0)
  assert.equal(advance(1).pullback, 0)
  assert.equal(impacts, 1)
  assert.ok(advance(40).pullback < 0)
  assert.ok(advance(riseMs - 41).shot)
  assert.equal(picture.pose.mode, 'cue')
  assert.equal(advance(1).pose.mode, 'table')
  assert.equal(picture.pose.cue, before.balls[0])
  assert.notEqual(picture.balls[0].x, before.balls[0].x)
  const lift = advance(120).carry!
  assert.ok(lift > 0 && lift < 1 && picture.shot)
  director.pause(true)
  advance(3000)
  assert.equal(picture.carry, lift)
  director.pause(false)
  advance(799 - riseMs - 120)
  assert.equal(picture.shot, null)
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
  advance(deliveryMs - 1)
  assert.equal(impacts, 1)
  advance(1)
  assert.equal(impacts, 2)
  advance(119)
  assert.equal(director.moving, true)
  advance(1)
  assert.equal(director.mode, 'table')
  assert.equal(director.moving, false)
  assert.equal(director.canSkip, false)
  assert.equal(finished, 2)

  // The 32% pocket-weight preset used to make the player wait for a rattle.
  // Move before the first contact, keep looking through the rise and let
  // the solver run its own clock regardless of every change of stance.
  const setup = LayoutEditor.preset('weight')
  const balls = setup.balls, red = setup.opening!
  const close = { ...stroke, before: { ...before, balls }, shot: red, sim: simulate(balls, red) }
  const drop = close.sim.events.find(e => e.kind === 'pot')!
  assert.ok(drop.t * 1000 > riseMs)
  const expected = structuredClone(close)
  director.camera('cue')
  director.start(close, () => finished++)
  assert.equal(advance(contactMs + 18).pose.mode, 'cue')
  const atImpact = picture.balls[0].z
  director.walk(.24)
  director.look(90, -23)
  director.magnify(1.15)
  advance(70)
  assert.notEqual(picture.balls[0].z, atImpact)
  assert.equal(picture.pose.azimuth, .24)
  assert.ok(picture.pose.lookYaw! > .1)
  assert.ok(picture.pose.lookPitch! < 0)
  assert.equal(picture.pose.zoom, 1.15)
  assert.equal(advance(riseMs - 88).pose.mode, 'table')
  assert.equal(picture.pose.azimuth, .24)
  assert.ok(picture.pose.lookYaw! > .1 && picture.rolling)
  director.crouch(true)
  assert.ok(advance(4).pose.crouchInspect)
  director.crouch(false)
  director.watch('low')
  assert.equal(advance(4).pose.crouchInspect, true)
  director.watch('table')
  assert.equal(advance(4).pose.crouchInspect, false)
  director.walk(-.13)
  assert.equal(advance(4).pose.mode, 'table')
  assert.ok(Math.abs(picture.pose.azimuth - .11) < 1e-8)
  assert.deepEqual(close, expected)
  advance(standMs)
  director.skip()
  assert.equal(finished, 3)
  const next = { ...red, direction: { x: -1, z: 0 } }
  director.show(close.sim.balls, next, 0, false, false)
  const nextPose = advance(16).pose
  assert.deepEqual(nextPose.station?.direction, red.direction)
  assert.deepEqual(nextPose.direction, next.direction)
  assert.equal(director.align(.00029), 0)
  assert.ok(Math.abs(advance(16).pose.azimuth - .11029) < 1e-8)
  assert.deepEqual(picture.pose.direction, next.direction)
  const standing = director.standingLine(next.direction)
  const bearing = Math.atan2(red.direction.z, red.direction.x) + .11029
  assert.ok(Math.abs(standing.x - Math.cos(bearing)) < 1e-9)
  assert.ok(Math.abs(standing.z - Math.sin(bearing)) < 1e-9)
  assert.equal(director.sightedShot, null)
  assert.equal(director.align(), 0)
  assert.equal(advance(16).pose.station, undefined)

  // An opponent's pre-shot changes only the visible cue. Replays and
  // AI shots must have a shaft even from the standing camera.
  director.show(before.balls, shot, .02, true, false, { observing: true })
  assert.deepEqual(advance(12).pose.station?.direction, next.direction)
  assert.deepEqual(picture.shot, shot)
  assert.equal(director.sightedShot, shot)
  assert.equal(picture.guides, false)
  director.look(230, -12)
  director.start(stroke, () => finished++)
  assert.equal(advance(drawMs).pullback, drawGap(shot.power))
  assert.equal(picture.shot, shot)
  assert.equal(picture.pose.lookYaw, 0)
  assert.equal(picture.pose.mode, 'table')
  assert.ok(!picture.guides && !picture.showPower3D)
  assert.ok(advance(contactMs - drawMs + 300).carry! > 0)
  assert.equal(advance(410).shot, null)
  director.skip()
  assert.equal(finished, 4)
})

test('backswing, follow-through and recovery respect real cue speed and clearance', () => {
  const f = newFrame()
  const shot = { direction: { x: 1, z: 0 }, power: .5, side: 0, vertical: 0, elevation: .035 }
  for (const power of [.01, .2, .5, 1]) {
    const move = cueMotion(f.balls, { ...shot, power })
    assert.equal(move(-deliveryMs / 1000), drawGap(power))
    assert.equal(move(0), 0)
    assert.ok(move(-.001) > 0 && move(.001) < 0)
    assert.ok(move(.3) > 0)
    for (let ms = -contactMs; ms <= 800; ms++) assert.ok(Number.isFinite(move(ms / 1000)))
  }
  for (const [side, vertical] of [[0, 0], [.8, .55], [0, -.9]]) {
    const move = cueMotion(f.balls, { ...shot, side, vertical })
    assert.ok(Math.abs(move(-1e-7) / 1e-7 - .66 * cueSpeed(shot.power, vertical, side)) < .00001)
  }
  const slow = cueMotion(f.balls, { ...shot, power: .01 })
  assert.ok(Math.abs(slow(.07)) < .001)
  const white = f.balls[0]
  Object.assign(f.balls[1], { x: white.x + 2 * white.r + .003, z: white.z })
  const constrained = cueMotion(f.balls, shot)
  assert.ok(Math.abs(constrained(.07)) < .003)
})
