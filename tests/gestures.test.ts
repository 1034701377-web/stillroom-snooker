import test from 'node:test'
import assert from 'node:assert/strict'
import { dragTurn, gestures, powerFromPercent, spinPad, wheelEffect, wheelPixels, type Gesture } from '../src/ui/gestures.ts'

test('a wheel notch is signed, fractional, and independent of delta mode', () => {
  for (const sign of [-1, 1]) {
    assert.equal(wheelPixels(120 * sign, 0), 120 * sign)
    assert.equal(wheelPixels(3 * sign, 1), 120 * sign)
    assert.equal(wheelPixels(sign, 2), 79 * sign)
    assert.equal(wheelPixels(.25 * sign, 0), .25 * sign)
  }
  assert.equal(wheelPixels(NaN, 0), 0)
})

test('wheel travel is reversible down to fractions of a pixel and saturates at both ends', () => {
  let power = .5
  function step(deltaY: number, deltaMode = 0, shiftKey = false) {
    const change = wheelEffect({ deltaY, deltaMode, altKey: false, shiftKey }, 'cue')
    assert.ok(change?.kind === 'power')
    return power = powerFromPercent(power * 100 + change.percent)
  }
  assert.equal(step(120), .56)
  assert.equal(step(-3, 1, true), .5)
  assert.equal(step(-100), .45)
  assert.equal(step(100, 0, true), .5)
  for (let i = 0; i < 20; i++) step(.5)
  assert.equal(power, .505)
  for (let i = 0; i < 20; i++) step(-.5)
  assert.equal(power, .5)
  assert.equal(step(1, 2), .5395)
  assert.equal(step(-1200), 0)
  assert.equal(step(3000), 1)
})

test('switching to watch mode routes even Alt+wheel to the camera, never to the cue', () => {
  const event = { deltaY: -100, deltaMode: 0, altKey: true, shiftKey: false }
  assert.deepEqual(wheelEffect(event, 'cue'), { kind: 'lift', radians: .02 })
  assert.deepEqual(wheelEffect({ ...event, shiftKey: true }, 'cue'), { kind: 'lift', radians: .02 })
  assert.deepEqual(wheelEffect({ ...event, deltaY: 120 }, 'cue'), { kind: 'lift', radians: -.024 })
  assert.deepEqual(wheelEffect(event, 'camera'), { kind: 'zoom', factor: Math.exp(.1) })
  assert.equal(wheelEffect(event, 'ignore'), null)
  for (const deltaY of [0, Infinity, NaN]) assert.equal(wheelEffect({ ...event, deltaY }, 'cue'), null)
})

test('small aim corrections preserve sign and large sweeps accelerate independently of sampling', () => {
  for (const touch of [true, false]) {
    const turn = (dx: number, dt: number) => dragTurn(dx, dt, false, touch)
    assert.ok(turn(1, 16) < .0003)
    assert.ok(turn(50, 25) > .15)
    assert.equal(turn(10, 20), -turn(-10, 20))
    assert.ok(Math.abs(turn(10, 20) - 5 * turn(2, 4)) < 1e-9)
    assert.equal(dragTurn(20, 10, true, touch), .002)
  }
})

function surface() {
  const captures = new Set<number>()
  const canvas = Object.assign(new EventTarget(), {
    setPointerCapture(id: number) { captures.add(id) },
    hasPointerCapture(id: number) { return captures.has(id) },
    releasePointerCapture(id: number) { captures.delete(id) },
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 } }
  })
  function send(type: string, x: number, options: Partial<PointerEvent> = {}) {
    canvas.dispatchEvent(Object.assign(new Event(type), {
      pointerId: 1, pointerType: 'mouse', clientX: x, clientY: 50,
      button: 0, buttons: type === 'pointerup' ? 0 : 1
    }, options))
  }
  return { canvas: canvas as unknown as HTMLCanvasElement, send }
}

function drag(kind: Gesture) {
  const { canvas, send } = surface()
  const log: unknown[][] = []
  let dragging = false
  const release = gestures(canvas, {
    cameraDrag(held) { dragging = held },
    begin: () => kind, canLook: () => kind === 'inspect',
    look: dx => log.push(['look', dx]), spin: dx => log.push(['spin', dx]),
    orbit: dx => log.push(['orbit', dx]), turn: delta => log.push(['turn', delta]),
    point: (action, x, _, tap) => log.push([action, x, tap]),
    releaseCue: cancel => log.push(['release', cancel]), releasePeek: () => log.push(['peek']),
    hover() {}, wheel() {}, zoom() {}, place() {}
  })
  return { send, log, release, get dragging() { return dragging } }
}

test('motion detail spans a captured camera drag and ends on every release path', () => {
  for (const kind of ['inspect', 'orbit', 'look', 'fine', 'place', 'pull'] as const) {
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'reset']) {
      const g = drag(kind)
      g.send('pointerdown', 20)
      assert.equal(g.dragging, false)
      g.send('pointermove', 24)
      assert.equal(g.dragging, kind !== 'place' && kind !== 'pull')
      if (end === 'reset') g.release()
      else g.send(end, 24)
      assert.equal(g.dragging, false)
    }
  }
})

test('the final mouse sample completes look, orbit and Alt spin without a stray tap', () => {
  for (const kind of ['inspect', 'orbit', 'spin'] as const) {
    const g = drag(kind === 'spin' ? 'inspect' : kind)
    const options = { altKey: kind === 'spin', button: kind === 'orbit' ? 2 : 0 }
    g.send('pointerdown', 300, options)
    g.send('pointermove', 320, options)
    g.send('pointerup', 390, options)
    g.send('lostpointercapture', 390, options)
    g.send('pointerup', 410, options)
    const action = kind === 'inspect' ? 'look' : kind
    assert.deepEqual(g.log, [[action, 20], [action, 70], ...(kind === 'orbit' ? [['peek']] : [])])
  }
})

test('a drag delivered as down/up alone is never a tap-to-aim or a zero-power preview', () => {
  const touch = { pointerType: 'touch', shiftKey: true }
  for (const kind of ['look', 'fine', 'pull'] as const) {
    const g = drag(kind)
    g.send('pointerdown', 100, touch)
    g.send('pointerup', 150, touch)
    assert.deepEqual(g.log, kind === 'look' ? [['orbit', 50]] : kind === 'fine' ? [['turn', .005]]
      : [['pull', 150, false], ['release', false]])
  }
  const tap = drag('pull')
  tap.send('pointerdown', 100, touch)
  tap.send('pointerup', 100, touch)
  assert.deepEqual(tap.log, [['release', true]])
})

test('cancellation, missing buttons and a pinch ending cannot deliver or repeat a gesture', () => {
  const mouse = drag('inspect')
  mouse.send('pointerdown', 20)
  mouse.send('pointermove', 100, { buttons: 0 })
  mouse.send('pointerup', 120)
  assert.deepEqual(mouse.log, [])
  const orbit = drag('orbit')
  orbit.send('pointerdown', 20, { button: 2 })
  orbit.send('pointermove', 60, { buttons: 2 })
  orbit.release()
  orbit.send('lostpointercapture', 60)
  orbit.send('pointerup', 80)
  assert.deepEqual(orbit.log, [['orbit', 40], ['peek']])
  const g = drag('pull')
  const touch = { pointerType: 'touch' }
  g.send('pointerdown', 50, touch)
  g.send('pointerdown', 120, { ...touch, pointerId: 2 })
  g.send('pointerup', 120, { ...touch, pointerId: 2 })
  g.send('lostpointercapture', 120, { ...touch, pointerId: 2 })
  g.send('pointercancel', 100, touch)
  g.send('lostpointercapture', 100, touch)
  g.send('pointerup', 150, touch)
  assert.deepEqual(g.log, [['release', true], ['peek']])
})

test('a spin pad takes its final sample and drops capture on a table reset', () => {
  const { canvas, send } = surface()
  const side: number[] = []
  const release = spinPad(canvas, x => side.push(x))
  send('pointerdown', 50)
  send('pointerup', 93)
  send('pointerdown', 7)
  release()
  send('pointermove', 75)
  send('pointerup', 50)
  send('pointerdown', 50)
  send('pointermove', 70, { buttons: 0 })
  send('pointerup', 80)
  assert.deepEqual(side, [0, 1, -1, 0])
  assert.equal(canvas.hasPointerCapture(1), false)
})
