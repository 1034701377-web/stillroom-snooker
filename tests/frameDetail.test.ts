import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Matrix4, PerspectiveCamera, Scene, type WebGLRenderer } from 'three'
import { Foley } from '../src/audio/foley.ts'
import { openingShot } from '../src/game/session.ts'
import { cameraRig } from '../src/render/camera.ts'
import { Director } from '../src/render/director.ts'
import { FrameBudget } from '../src/render/resolution.ts'
import { stillTable } from '../src/render/still.ts'
import { contactMs } from '../src/render/stroke.ts'
import type { Picture, Pose, View } from '../src/render/view.ts'
import { newFrame } from '../src/rules/index.ts'

test('interrupting a sweep clears isolated stalls without erasing a learned limit', () => {
  const budget = new FrameBudget()
  const px = 1280 * 720
  for (const start of [0, 2000, 4000]) {
    assert.equal(budget.scale(start, px, 'moving'), 1)
    assert.equal(budget.scale(start + 210, px, 'moving'), 1)
    assert.equal(budget.scale(start + 225, px, 'still'), 1)
  }
  for (const t of [6000, 6210, 8000, 8210]) assert.equal(budget.scale(t, px, 'moving'), 1)
  const limit = budget.scale(8420, px, 'moving')
  assert.ok(limit < 1)
  assert.equal(budget.scale(8436, px, 'still'), 1)
  assert.equal(budget.scale(9800, px, 'moving'), limit)
})

test('small mouse nudges land immediately and larger head turns still glide', () => {
  const frame = newFrame()
  const pose: Pose = { mode: 'table', cue: frame.balls[0], direction: { x: 1, z: 0 }, azimuth: 0, tilt: .47, zoom: 1 }
  const camera = new PerspectiveCamera(), update = cameraRig(camera)
  update(pose, 1280, 720, 1)
  const before = camera.quaternion.clone()
  assert.equal(update({ ...pose, lookYaw: .001225 }, 1280, 720, 17), false)
  assert.ok(Math.abs(before.angleTo(camera.quaternion) - .001225) < 1e-10)
  assert.equal(update({ ...pose, lookYaw: .12 }, 1280, 720, 33), true)
})

test('a paused return from a peek has no pending redraw and resumes from the frozen angle', t => {
  let now = 1000, scheduled: FrameRequestCallback | undefined, picture!: Picture
  t.mock.method(performance, 'now', () => now)
  Object.assign(globalThis, { window: new EventTarget(), innerWidth: 1280,
    requestAnimationFrame(cb: FrameRequestCallback) { scheduled = cb; return 1 } })
  t.after(() => {
    for (const key of ['window', 'innerWidth', 'requestAnimationFrame']) Reflect.deleteProperty(globalThis, key)
  })
  const view: View = { threeD: true, resize() {}, point: () => null, project: () => ({ x: 640, y: 360 }),
    draw(p) { picture = p; return true } }
  const director = new Director(view, new Foley(), () => {})
  const before = newFrame(), shot = openingShot('practice', before, null)
  const sim = { balls: before.balls, duration: 4, events: [], frames: [], firstHits: [], potted: [],
    outOfBounds: [], jumpFoul: false, pushedTouching: [], cueStrikes: 1 }
  function paint() {
    const cb = scheduled
    scheduled = undefined
    assert.ok(cb)
    cb(now)
  }
  director.camera('cue')
  director.orbit(170, 0)
  director.releasePeek()
  director.start({ before, shot, sim, after: before, elapsed: 0 }, () => {})
  now += 50
  director.pause(true)
  paint()
  assert.equal(picture.refresh, 'paused')
  assert.equal(scheduled, undefined)
  const frozen = picture.pose.peek!
  now += 3000
  director.pause(false)
  now += 16
  paint()
  assert.ok(Math.abs(picture.pose.peek! - frozen * Math.exp(-16 / 85)) < 1e-12)
})

test('an integrated step arriving at natural rest reaches the replacement picture once', t => {
  let now = 1000, scheduled: FrameRequestCallback | undefined, last!: Picture
  let turn: Pose['turn']
  t.mock.method(performance, 'now', () => now)
  Object.assign(globalThis, { window: new EventTarget(), innerWidth: 1280,
    requestAnimationFrame(cb: FrameRequestCallback) { scheduled = cb; return 1 } })
  t.after(() => {
    for (const key of ['window', 'innerWidth', 'requestAnimationFrame']) Reflect.deleteProperty(globalThis, key)
  })
  const camera = new PerspectiveCamera(), rig = cameraRig(camera)
  const view: View = { threeD: true, resize() {}, point: () => null, project: () => ({ x: 640, y: 360 }),
    draw(p, time) { last = p; return rig(p.pose, 1280, 720, time) } }
  const director = new Director(view, new Foley(), () => {}, () => turn)
  const before = newFrame(), shot = openingShot('practice', before, null)
  const sim = { balls: before.balls, duration: 4, events: [], frames: [], firstHits: [], potted: [],
    outOfBounds: [], jumpFoul: false, pushedTouching: [], cueStrikes: 1 }
  function paint() {
    const cb = scheduled
    scheduled = undefined
    assert.ok(cb)
    cb(now)
  }
  director.camera('table')
  const show = () => director.show(before.balls, shot, 0, false, false)
  director.start({ before, shot, sim, after: before, elapsed: 0 }, show)
  now += contactMs + 3200
  paint()
  director.walk(.15)
  turn = 'final'
  now += 810
  paint()
  turn = undefined
  now += 16
  paint()
  assert.equal(last.pose.turn, 'final')
  assert.equal(last.refresh, undefined)
  assert.equal(scheduled, undefined)
  show()
  paint()
  assert.equal(last.pose.turn, undefined)
  assert.equal(scheduled, undefined)
})

test('a cold rolling view prepares once and a last-frame matrix change rebuilds its depth copy', async t => {
  let idle: IdleRequestCallback | undefined, jobs = 0, captures = 0, target: unknown
  Object.assign(globalThis, { window: { requestIdleCallback(cb: IdleRequestCallback) { jobs++; idle = cb } } })
  t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
  const fixed = new Group(), live = new Group(), scene = new Scene(), camera = new PerspectiveCamera()
  const renderer = {
    domElement: new EventTarget(),
    getContext: () => ({ getExtension: () => ({}), getInternalformatParameter: () => new Int32Array([4]),
      isContextLost: () => false }),
    getDrawingBufferSize(size: { set(w: number, h: number): void }) { size.set(960, 540) },
    getRenderTarget: () => target, setRenderTarget(value: unknown) { target = value },
    compileAsync: async () => {},
    render() {
      if (target) { captures++; assert.equal(live.visible, false) }
      else assert.equal(live.visible, true)
    }
  } as unknown as WebGLRenderer
  const table = stillTable(renderer, scene, camera, [fixed], [live])
  const matrix = new Matrix4().makeTranslation(1, 0, 0)
  table.sameView(matrix)
  for (let i = 0; i < 3; i++) table.draw(true, true)
  assert.equal(jobs, 1)
  assert.equal(captures, 0)
  idle!({} as IdleDeadline)
  await Promise.resolve()
  await Promise.resolve()
  assert.ok(table.ready)
  table.draw(true, true)
  table.draw(true, true)
  assert.equal(captures, 1)
  assert.ok(table.sameView(matrix))
  matrix.elements[12] += .0001
  assert.equal(table.sameView(matrix), false)
  table.draw(true, true)
  table.draw(true, true)
  assert.equal(captures, 2)
  assert.ok(fixed.visible && live.visible)
})
