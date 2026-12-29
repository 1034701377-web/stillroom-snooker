import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { bindTableInput } from '../src/app/tableInput.ts'
import { Foley } from '../src/audio/foley.ts'
import { addressShot } from '../src/game/bridge.ts'
import { heading } from '../src/game/aim.ts'
import { newMatch } from '../src/game/match.ts'
import { openingShot, playShot } from '../src/game/session.ts'
import type { Shot } from '../src/game/types.ts'
import { cameraRig } from '../src/render/camera.ts'
import { lowerMs, normalPitch, standMs } from '../src/render/stroke.ts'
import { Director } from '../src/render/director.ts'
import type { Picture, View } from '../src/render/view.ts'
import { newFrame } from '../src/rules/index.ts'
import { AimKeys, turnMotion } from '../src/ui/aimKeys.ts'

const bearing = (shot: Shot) => Math.atan2(shot.direction.z, shot.direction.x)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`)

// Drive the actual event bindings and director with independent event, dispatch
// and paint times. No browser or rendering loop is needed for these sequences.
function table(t: TestContext, placing = false) {
  let now = 1000
  let requests = 0
  let draw!: FrameRequestCallback, picture!: Picture
  const elements = new Map<string, EventTarget>()
  const doc = Object.assign(new EventTarget(), {
    hidden: false, activeElement: null as EventTarget | null,
    getElementById(id: string) {
      if (!elements.has(id)) elements.set(id, new EventTarget())
      return elements.get(id)!
    }
  })
  const browser = {
    document: doc, window: new EventTarget(), innerWidth: 1280, innerHeight: 720,
    HTMLButtonElement: class {}, HTMLInputElement: class {},
    requestAnimationFrame(callback: FrameRequestCallback) { draw = callback; return ++requests }
  }
  Object.assign(globalThis, browser)
  t.after(() => {
    for (const key of Object.keys(browser)) Reflect.deleteProperty(globalThis, key)
  })
  t.mock.method(performance, 'now', () => now)
  const captures = new Set<number>()
  const canvas = Object.assign(new EventTarget(), {
    focus() { doc.activeElement = canvas },
    setPointerCapture(id: number) { captures.add(id) },
    hasPointerCapture(id: number) { return captures.has(id) },
    releasePointerCapture(id: number) { captures.delete(id) }
  })
  const view: View = {
    threeD: true, resize() {}, draw(p) { picture = p },
    project: p => ({ x: 640 + p.x * 300, y: 360 + p.z * 300 }),
    point: (x, y) => ({ x: (x - 640) / 300, z: (y - 360) / 300 })
  }
  const frame = newFrame()
  let aim = openingShot('practice', frame, null)
  const shots: Shot[] = []
  const director = new Director(view, new Foley(), () => {}, time => input.advance(time))
  const aimUI = () => director.show(frame.balls, aim, 0, director.cueView, false)
  const input = bindTableInput(canvas as unknown as HTMLCanvasElement, director, {
    read: () => ({ mode: 'practice', modal: false, frame, aim, manualLift: 0, editing: null, placing, jump: false }),
    mayShoot: () => !director.moving, retryEnabled: () => false,
    adjust(direction) { aim = { ...aim, direction }; aimUI() },
    changeCue(shot) { aim = shot; aimUI() },
    strike() {
      const shot = aim
      shots.push(shot)
      input.release()
      const sim = { balls: frame.balls, duration: 4, events: [], frames: [], firstHits: [], potted: [],
        outOfBounds: [], jumpFoul: false, pushedTouching: [], cueStrikes: 1 }
      director.start({ before: frame, shot, sim, after: frame, elapsed: 0 }, () => {
        if (!director.observingTable) input.release()
        aim = { ...shot, power: .5 }
        aimUI()
      })
    },
    finishPlacement(stance = 'table') {
      placing = false
      input.release()
      director.camera(stance, true)
      aimUI()
    },
    action(id) { if (id === 'reposition' && frame.inHand) placing = true },
    finishEditing() {}, placeAt() {}, aimUI, refresh() {}, icons() {}
  })
  director.camera('table', true)
  aimUI()
  function key(name: string, at: number, down = true, shiftKey = false, dispatched = at, altKey = false) {
    now = dispatched
    const e = Object.assign(new Event(down ? 'keydown' : 'keyup', { cancelable: true }), { key: name, shiftKey, altKey })
    Object.defineProperty(e, 'timeStamp', { value: at })
    doc.dispatchEvent(e)
    return e.defaultPrevented
  }
  function paint(at: number) {
    now = at
    draw(at)
    return picture.pose
  }
  function pointer(type: string, x: number, y: number, pointerType: string, button = 0, shiftKey = false, altKey = false) {
    canvas.dispatchEvent(Object.assign(new Event(type), {
      pointerType, pointerId: 1, shiftKey, altKey, clientX: x, clientY: y, button, buttons: type === 'pointerup' ? 0 : button === 2 ? 2 : 1
    }))
  }
  const mouse = (type: string, x: number, y: number, button = 0) => pointer(type, x, y, 'mouse', button)
  function wheel(deltaY: number) {
    canvas.dispatchEvent(Object.assign(new Event('wheel'), { deltaY, deltaMode: 0 }))
  }
  return { key, paint, mouse, pointer, wheel, doc, canvas, director, shots, input, frame,
    get requests() { return requests }, get picture() { return picture }, get aim() { return aim } }
}

test('a two-pixel look keeps motion detail without polling and restores detail on release', t => {
  const game = table(t)
  game.paint(1100)
  game.mouse('pointerdown', 430, 315)
  game.mouse('pointermove', 432, 315)
  const requested = game.requests
  game.paint(1250)
  assert.equal(game.picture.refresh, 'drag')
  assert.equal(game.requests, requested)
  game.mouse('pointerup', 432, 315)
  assert.equal(game.requests, requested + 1)
  game.paint(1500)
  assert.equal(game.picture.refresh, undefined)
  assert.equal(game.requests, requested + 1)
})

test('spin hands control back to A/D with either order of key release', t => {
  const game = table(t)
  game.key('w', 1000)
  assert.ok(game.key('Alt', 2200, true, false, 2200, true))
  // A plain browser shortcut without a preceding spin stays untouched.
  assert.equal(game.key('d', 2210, true, false, 2210, true), false)
  near(bearing(game.aim), 0)
  game.key('d', 2220, false)
  for (const event of ['pointerdown', 'pointerup']) {
    game.pointer(event, event === 'pointerdown' ? 300 : 340, 350, 'mouse', 0, false, true)
  }
  assert.ok(game.aim.side > .2)
  assert.equal(game.doc.activeElement, game.canvas)
  assert.ok(game.key('d', 2240, true, false, 2240, true))
  assert.ok(game.key('Alt', 2250, false))
  const at = bearing(game.aim)
  assert.ok(at < 0)
  game.paint(2380)
  assert.ok(bearing(game.aim) < at)
  game.key('d', 2390, false)
  game.paint(2800)
  const end = bearing(game.aim)
  game.key('a', 2810)
  game.paint(2910)
  assert.ok(bearing(game.aim) > end)
})

test('camera and strike buttons share the event clock with held keyboard turns', t => {
  const game = table(t)
  const click = (at: number) => Object.defineProperty(new Event('click'), 'timeStamp', { value: at })
  game.key('d', 1000, true, false, 1270)
  game.input.camera('cue', click(1090))
  game.input.strike(click(1160))
  game.key('d', 1300, false)
  const keys = new AimKeys()
  const expected = keys.change('d', true, false, false, 1000) + keys.stance(true, 1090) + keys.advance(1160)
  assert.equal(game.shots.length, 1)
  near(bearing(game.shots[0]), expected)
})

test('a queued W splits standing and cue travel at the key event, even without an intervening frame', t => {
  const game = table(t)
  game.key('a', 1000)
  game.key('w', 1050, true, false, 1200)
  game.key('a', 1100, false, false, 1200)
  game.paint(1450)
  const keys = new AimKeys()
  const expected = keys.change('a', true, false, false, 1000) + keys.stance(true, 1050)
    + keys.change('a', false, false, true, 1100) + keys.advance(1450)
  near(bearing(game.aim), expected)
})

test('T is inert and V cannot accept a placement or enter an overhead stance', t => {
  const game = table(t, true)
  game.key('t', 1100)
  assert.equal(game.paint(1200).mode, 'table')
  game.key('v', 1300)
  assert.equal(game.paint(1400).mode, 'table')
  game.key('w', 1500)
  game.key('t', 1600)
  assert.equal(game.paint(1700).mode, 'cue')
  game.key('v', 1800)
  assert.equal(game.paint(1900).mode, 'table')
  game.key('v', 2000)
  assert.equal(game.paint(2100).mode, 'cue')
})

test('sweeping past the brown and an obstructing ball keeps the seated eye and the lens level', t => {
  const game = table(t), eye = new PerspectiveCamera(), rig = cameraRig(eye)
  const { balls } = game.frame, white = balls[0]
  const [red] = balls.slice(1)
  Object.assign(red, { x: white.x - .069, z: white.z })
  game.key('w', 1000)
  const heights: number[] = [], lenses: number[] = [], angles: number[] = []
  for (let i = 0; i <= 360; i++) {
    const direction = heading(i * Math.PI / 180)
    const shot = addressShot(balls, { ...game.aim, direction })
    game.director.show(balls, shot, .015, true, true, { lift: 0 })
    const ms = 1000 + lowerMs + i * 20, pose = game.paint(ms)
    rig({ ...pose, turn: 'sweep' }, 1920, 936, ms)
    assert.equal(pose.tilt, normalPitch)
    heights.push(eye.position.y)
    angles.push(shot.elevation)
    lenses.push(eye.fov)
    assert.ok(Math.abs(new Vector3().copy(white).project(eye).y + .152) < 1e-9)
  }
  assert.ok(Math.max(...angles) - Math.min(...angles) > .15, 'the shaft really did clear an obstruction')
  assert.equal(new Set(heights).size, 1)
  assert.equal(new Set(lenses).size, 1)
})

test('a mid-lean reversal carries the cue continuously and finishes a short return promptly', t => {
  const game = table(t), eye = new PerspectiveCamera(), rig = cameraRig(eye)
  const paint = (at: number) => {
    const state = game.paint(at)
    rig(state, 1280, 720, at)
    return { carry: game.picture.carry, y: eye.position.y, duration: state.stanceDuration }
  }
  const start = paint(1000)
  game.key('w', 1100)
  paint(1100)
  const before = paint(1100 + lowerMs / 3)
  assert.ok(before.carry! > .6 && before.carry! < .9)
  game.key('s', 1500)
  const back = paint(1500)
  near(before.carry!, back.carry!)
  near(before.y, back.y)
  assert.ok(back.duration! < .65 * standMs)
  const half = paint(1650)
  assert.ok(half.y > back.y && half.carry! > back.carry!)
  game.key('w', 1650)
  const again = paint(1650)
  near(half.carry!, again.carry!)
  near(half.y, again.y)
  assert.ok(paint(1650 + lowerMs).y < before.y)
  assert.ok(game.picture.shot && !game.picture.carry)
  game.key('s', 2900)
  paint(2900)
  near(paint(2900 + standMs).y, start.y)
  assert.equal(game.picture.shot, null)
})

for (const key of ['w', 'Enter']) {
  test(`accepting the white with ${key} keeps all travel up to confirmation and releases the old turn`, t => {
    const game = table(t, true)
    game.key('ArrowLeft', 1000)
    game.key(key, 1100, true, false, 1250)
    game.key('ArrowLeft', 1300, false)
    assert.equal(game.paint(1550).mode, key === 'w' ? 'cue' : 'table')
    near(bearing(game.aim), .00029 + turnMotion(.1, false, false).angle)
  })
}

test('one press through W, S, ArrowUp, keyup and Space gives the same stroke at 8–240 Hz or with no paints', t => {
  const game = table(t)
  let start = 1000, reference = 0
  for (const hz of [240, 60, 24, 8, 0]) {
    const base = bearing(game.aim)
    let next = 1000 / hz
    function key(name: string, ms: number, down = true) {
      while (next < ms) {
        game.paint(start + next)
        next += 1000 / hz
      }
      game.key(name, start + ms, down)
    }
    key('a', 0)
    key('w', 85)
    key('s', 235)
    key('ArrowUp', 410)
    key('a', 456, false)
    key(' ', 473)
    const delta = bearing(game.shots.at(-1)!) - base
    if (hz === 240) reference = delta
    assert.ok(delta > .15)
    near(delta, reference)
    game.director.skip()
    start += 1000
  }
})

test('the eye turns with the cue throughout a lean, a reversal and a second lean between frames', t => {
  const game = table(t)
  const eye = new PerspectiveCamera(), rig = cameraRig(eye)
  const facing = new Vector3()
  function check(at: number) {
    const pose = game.paint(at)
    rig(pose, 1280, 800, at)
    eye.getWorldDirection(facing)
    near(Math.atan2(facing.z, facing.x), bearing(game.aim))
    return eye.position.y
  }
  check(1000)
  game.key('a', 1100)
  const standing = check(1420)
  game.key('w', 1450)
  check(1510)
  const halfway = check(1700)
  assert.ok(halfway < standing)
  game.key('s', 1720)
  const returning = check(1980)
  assert.ok(returning > halfway)
  game.key('w', 2000)
  game.key('a', 2070, false)
  check(2100)
  check(2230)
  assert.ok(check(2550) < halfway)
})

test('striking between frames while leaning keeps the final key step in the delivery view', t => {
  const game = table(t)
  const eye = new PerspectiveCamera(), rig = cameraRig(eye)
  function paint(at: number) {
    rig(game.paint(at), 1280, 800, at)
    const view = eye.getWorldDirection(new Vector3())
    return Math.atan2(view.z, view.x)
  }
  paint(1000)
  game.key('d', 1100)
  paint(1400)
  game.key('w', 1420)
  paint(1460)
  game.key(' ', 1540)
  game.key('d', 1550, false)
  const shot = bearing(game.shots[0])
  near(paint(1585), shot)
  near(paint(1770), shot)
  near(paint(1960), shot)
})

test('a frame covering the entire release tail brings the eye exactly onto the final line', t => {
  const game = table(t)
  for (const start of [1000, 2000]) {
    const eye = new PerspectiveCamera(), rig = cameraRig(eye)
    if (start === 2000) game.key('w', start)
    game.key('a', start)
    rig(game.paint(start), 1280, 720, start)
    rig(game.paint(start + 320), 1280, 720, start + 320)
    game.key('a', start + 360, false)
    const last = game.paint(start + 910)
    assert.equal(last.turn, 'final')
    rig(last, 1280, 720, start + 910)
    const d = eye.getWorldDirection(new Vector3())
    near(Math.atan2(d.z, d.x), bearing(game.aim))
    assert.equal(game.paint(start + 950).turn, undefined)
  }
})

for (const strike of [' ', 'Enter']) {
  test(`${strike === ' ' ? 'Space' : strike} samples the held turn once, then ignores the old key release`, t => {
    const game = table(t)
    game.key('w', 1000)
    game.key('d', 1010)
    game.wheel(.5)
    game.paint(1030)
    game.key(strike, 1110, true, false, 1200)
    game.key('d', 1210, false)
    const pose = game.paint(2100)
    assert.equal(game.shots.length, 1)
    near(bearing(game.shots[0]), -.00022 - turnMotion(.1, true, false).angle)
    assert.equal(game.shots[0].power, .50025)
    assert.equal(pose.station, undefined)
    assert.equal(pose.azimuth, 0)
  })
}

test('asking for the same stance again leaves a held turn and mouse look intact', t => {
  const game = table(t)
  game.key('w', 1000)
  game.mouse('pointerdown', 200, 250)
  game.mouse('pointermove', 240, 250)
  game.mouse('pointerup', 240, 250)
  game.key('a', 1010)
  game.paint(1080)
  game.key('ArrowUp', 1090)
  const pose = game.paint(1310)
  near(bearing(game.aim), .00022 + turnMotion(.3, true, false).angle)
  near(pose.lookYaw!, 40 * .001225)
  game.key('r', 1320)
  assert.equal(game.paint(1450).lookYaw, 0)
})

test('T cannot interrupt a held walk or a release tail, V alternates standing and low during play', t => {
  const game = table(t)
  game.key('w', 1000)
  game.key(' ', 1010)
  game.key('a', 1100)
  const at = game.paint(1180).azimuth
  game.key('a', 1200, false)
  game.key('t', 1210)
  const after = game.paint(1230)
  assert.equal(after.mode, 'cue')
  assert.ok(after.azimuth > at)
  game.key('s', 1250)
  game.key('v', 1300)
  assert.equal(game.paint(1330).crouchInspect, true)
  game.key('t', 1340)
  assert.equal(game.paint(1360).crouchInspect, true)
  game.key('v', 1390)
  assert.equal(game.paint(1420).crouchInspect, false)
  near(bearing(game.aim), 0)
})

test('a look and observer zoom persist through changes of watching height until W adopts the line', t => {
  const game = table(t)
  game.key('w', 1000)
  game.mouse('pointerdown', 240, 150)
  game.mouse('pointerup', 340, 180)
  const cue = game.paint(1100)
  near(cue.lookYaw!, .1225)
  game.key('t', 1200)
  near(game.paint(1300).lookPitch!, .0216)
  near(game.paint(1500).lookYaw!, .1225)
  game.key(' ', 1600)
  game.key('s', 1700)
  game.wheel(-100)
  game.key('v', 1800)
  near(game.paint(1900).zoom, Math.exp(.1))
  game.key('v', 2000)
  near(game.paint(2100).zoom, Math.exp(.1))
  game.director.skip()
  const standing = game.paint(2400)
  near(standing.lookYaw!, .1225)
  near(standing.zoom, Math.exp(.1))
  game.key('w', 2500)
  const aimed = game.paint(2600)
  near(bearing(game.aim), 0)
  assert.equal(aimed.lookYaw, 0)
  assert.equal(aimed.zoom, 1)
})

test('a temporary X release never stands up a player who chose W while watching', t => {
  const game = table(t)
  game.key('w', 1000)
  game.key(' ', 1010)
  game.key('x', 1100)
  game.key('w', 1200)
  game.key('x', 1300, false)
  assert.equal(game.paint(1400).crouchInspect, true)
  game.key('x', 1500)
  game.key('x', 1600, false)
  assert.equal(game.paint(1700).crouchInspect, true)
  game.director.skip()
  assert.equal(game.paint(1760).crouchInspect, true)
  game.key('s', 1800)
  assert.equal(game.paint(1900).crouchInspect, false)
})

test('a held walk and a left drag continue through natural rest, then W adopts just the walking angle', t => {
  const game = table(t)
  game.key('w', 1000)
  game.key(' ', 1010)
  game.paint(5000)
  game.key('d', 5150)
  game.mouse('pointerdown', 210, 150)
  game.mouse('pointermove', 250, 150)
  const moving = game.paint(5220).azimuth
  game.paint(5350)
  assert.equal(game.director.moving, false)
  game.mouse('pointerup', 320, 200)
  const stopped = game.paint(5400)
  assert.ok(stopped.azimuth < moving)
  near(stopped.lookYaw!, 110 * .001225)
  near(bearing(game.aim), 0)
  game.key('w', 5450)
  near(bearing(game.aim), -.00029 - turnMotion(.3, false, false).angle)
  game.paint(5550)
  near(bearing(game.aim), -.00029 - turnMotion(.3, false, false).angle - .0492)
  near(bearing(game.shots[0]), 0)
})

test('replay inspection preserves the prepared cue line while a deliberate orbit picks a new one', t => {
  const game = table(t), frame = newFrame()
  const stroke = playShot('practice', frame, openingShot('practice', frame, null), 0,
    { match: newMatch(), frameMs: 0, lift: 0 })
  game.key('w', 1000)
  game.key('a', 1100)
  game.key('a', 1500, false)
  game.paint(2100)
  const prepared = game.aim
  assert.ok(bearing(prepared) > .15)
  for (const at of [2200, 4200]) {
    const orbit = at === 4200
    game.director.start(stroke, () => {
      game.director.resumeAim(stroke.after.balls[0], prepared.direction)
      game.director.show(stroke.after.balls, prepared, 0, false, false)
    })
    game.key('w', at)
    game.key('s', at + 200)
    if (orbit) {
      game.mouse('pointerdown', 400, 400, 2)
      game.mouse('pointerup', 325, 400, 2)
    }
    game.director.skip()
    game.key('w', at + 500)
    near(bearing(game.aim), orbit ? .45 : bearing(prepared))
  }
})

test('a standing nudge starts on the walked line and only a deliberate Shift-click picks a new one', t => {
  const game = table(t)
  game.key('w', 1000)
  game.key(' ', 1010)
  game.mouse('pointerdown', 400, 400, 2)
  game.mouse('pointerup', 325, 400, 2)
  near(bearing(game.aim), 0)
  game.director.skip()
  game.key('s', 1100)
  game.key('a', 1220, true, true)
  game.key('a', 1230, false, true)
  game.key('w', 1300)
  near(bearing(game.aim), .45 + .000075)
  const original = bearing(game.aim)
  const pick = () => {
    game.pointer('pointerdown', 440, 450, 'mouse', 0, true)
    game.pointer('pointerup', 440, 450, 'mouse', 0, true)
  }
  pick()
  near(bearing(game.aim), original)
  game.key('s', 1400)
  game.mouse('pointerdown', 440, 450)
  game.mouse('pointerup', 440, 450)
  near(bearing(game.aim), original)
  game.pointer('pointerdown', 440, 450, 'mouse', 0, true)
  game.pointer('pointerup', 452, 460, 'mouse', 0, true)
  near(bearing(game.aim), original)
  game.key('d', 1410)
  game.key('d', 1510, false)
  pick()
  const white = newFrame().balls[0], target = game.director.view.point(440, 450)!
  const picked = Math.atan2(target.z - white.z, target.x - white.x)
  near(bearing(game.aim), picked)
  game.paint(1750)
  near(bearing(game.aim), picked)
})

test('an interrupted pull restores exact power and a late pointerup cannot strike', t => {
  const game = table(t)
  const power = .501234567891
  game.aim.power = power
  game.key('w', 1000)
  const white = game.director.view.project(newFrame().balls[0])
  const touch = (type: string, distance: number) => game.pointer(type, white.x - 47 - distance, white.y, 'touch')
  for (const end of ['pointercancel', 'lostpointercapture', 'blur', 'stand']) {
    touch('pointerdown', 0)
    touch('pointermove', 50)
    assert.ok(game.aim.power < .3)
    if (end === 'stand') game.key('s', 1100)
    else if (end === 'blur') window.dispatchEvent(new Event('blur'))
    else touch(end, 50)
    touch('pointerup', 120)
    assert.equal(game.shots.length, 0)
    assert.equal(game.aim.power, power)
  }
})

test('hiding the document, losing focus or entering chat clears held keys and captured pointers', t => {
  const game = table(t)
  for (const start of [1000, 12000, 23000]) {
    game.key('a', start)
    game.mouse('pointerdown', 200, 200)
    game.paint(start + 80)
    const stopped = bearing(game.aim)
    if (start === 1000) {
      game.doc.hidden = true
      game.doc.dispatchEvent(new Event('visibilitychange'))
      game.doc.hidden = false
    } else if (start === 12000) window.dispatchEvent(new Event('blur'))
    else game.doc.getElementById('words').dispatchEvent(new Event('focus'))
    game.mouse('pointermove', 370, 300)
    game.mouse('pointerup', 410, 300)
    game.key('a', start + 10000, false)
    const pose = game.paint(start + 10500)
    near(bearing(game.aim), stopped)
    assert.equal(pose.lookYaw, 0)
    assert.equal(pose.turn, undefined)
  }
})
