import { clamp } from '../game/aim.ts'
import { RADIUS, TIP_OFFSET } from '../game/table.ts'
import type { Ball, Shot } from '../game/types.ts'
import type { View } from '../render/view.ts'

export type Gesture = 'place' | 'edit' | 'aim' | 'fine' | 'inspect' | 'orbit' | 'look' | 'pull' | 'none'
type Screen = { x: number; y: number }
interface Handlers {
  begin: (x: number, y: number, coarse: boolean) => Gesture
  point: (action: Gesture, x: number, y: number, tap: boolean, coarse: boolean) => void
  turn: (delta: number) => void
  orbit: (dx: number, dy: number) => void
  canLook: (button: number) => boolean
  look: (dx: number, dy: number) => void
  zoom: (factor: number) => void
  wheel: (e: WheelEvent) => void
  spin: (dx: number, dy: number) => void
  hover: (p: Screen | null) => void
  place: (p: Screen, confirm: boolean) => void
  releasePeek: () => void
  releaseCue: (cancel: boolean) => void
}

// WheelEvent units measured at the practice table. A detent can arrive as
// 100 or 120 pixels, or three lines. Keep fractional trackpad travel.
export function wheelPixels(delta: number, mode: number) {
  if (!Number.isFinite(delta)) return 0
  return mode === 1 ? delta * 40 : mode === 2 ? delta * 79 : delta
}

/** Preserve subpixel travel while keeping repeated detents reversible. */
export function powerFromPercent(percent: number) {
  return clamp(Math.round(percent * 1e7), 0, 1e9) / 1e9
}

type WheelInput = Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'altKey' | 'shiftKey'>
type WheelEffect = { kind: 'power', percent: number } | { kind: 'lift', radians: number } |
  { kind: 'zoom', factor: number }

/** A wheel event affects exactly one control. Shift reveals the same power
 * in figures, and only reduces the steps for elevation and camera zoom. */
export function wheelEffect(event: WheelInput, target: 'cue' | 'camera' | 'ignore'): WheelEffect | null {
  const pixels = wheelPixels(event.deltaY, event.deltaMode)
  if (!pixels || target === 'ignore') return null
  const step = event.shiftKey ? .1 : 1
  if (target === 'camera') return { kind: 'zoom', factor: Math.exp(-pixels * .001 * step) }
  if (event.altKey) return { kind: 'lift', radians: -pixels * .0002 * step }
  return { kind: 'power', percent: pixels * .05 }
}

// 80 µm at the tip per CSS pixel. Device pixel ratio and the current
// camera magnification must not change how much side a drag applies.
export const tipTravel = .00008 / (RADIUS * TIP_OFFSET)

export function dragTurn(dx: number, dt: number, fine: boolean, touch: boolean) {
  if (fine) return dx * .0001
  const speed = Math.abs(dx) / Math.max(4, dt)
  const k = Math.min(1, Math.max(0, (speed - .09) / (touch ? 1.08 : 1.44)))
  // Fine adjustments stay under a pixel at table length. A quick sweep
  // can still follow a different ball without lifting the mouse.
  return dx * (.00022 + (touch ? .0036 : .003) * k * k * (3 - 2 * k))
}

/** Only a press on the projected shaft can begin a stroke. On small screens
 * the available pull is limited by the edge of the canvas. */
export function grabCue(view: View, ball: Ball, shot: Shot, x: number, y: number, touch: boolean) {
  const { direction: d, elevation } = shot
  const rise = Math.sin(elevation), slope = Math.cos(elevation)
  const lift = shot.vertical * RADIUS * TIP_OFFSET, side = shot.side * RADIUS * TIP_OFFSET
  function shaft(t: number, offset = side) {
    const along = lift * rise - t * slope
    return view.project({ x: ball.x + along * d.x - offset * d.z, z: ball.z + along * d.z + offset * d.x },
      ball.y + lift * slope + t * rise)
  }
  const tip = shaft(.049), sample = shaft(.105)
  const length = Math.hypot(sample.x - tip.x, sample.y - tip.y)
  if (!Number.isFinite(length) || length < 3) return null
  const ux = (sample.x - tip.x) / length, uy = (sample.y - tip.y) / length
  const dx = x - tip.x, dy = y - tip.y
  const off = dx * uy - dy * ux, along = dx * ux + dy * uy
  // Project the real shaft width at the pointer. Near the lower edge of
  // the display, even the narrow end can be several dozen pixels across.
  const a = shaft(.049, side + .0047), b = shaft(.105, side + .0048)
  const radius = Math.hypot(a.x - tip.x, a.y - tip.y)
  const width = radius + (Math.hypot(b.x - sample.x, b.y - sample.y) - radius) * along / length
  if (!Number.isFinite(width)) return null
  if (along < -(touch ? 5 : 1) || Math.abs(off) > Math.max(touch ? 16 : 7, width + (touch ? 8 : 2))) return null
  const butt = shaft(1.48)
  if (along > Math.hypot(butt.x - tip.x, butt.y - tip.y)) return null
  const horizontal = ux ? ((ux < 0 ? 0 : innerWidth) - x) / ux : Infinity
  const vertical = uy ? ((uy < 0 ? 0 : innerHeight) - y) / uy : Infinity
  const travel = Math.min(204, Math.min(horizontal, vertical) * .86)
  if (travel < 38) return null
  return { x, y, ux, uy, travel, power: shot.power, distance: 0 }
}

/** Do not apply a tap until release. A second finger can take over without moving the white. */
export function gestures(canvas: HTMLCanvasElement, handlers: Handlers) {
  const points = new Map<number, Screen>()
  let active: Gesture = 'none'
  let start: Screen = { x: 0, y: 0 }
  let dragged = false, pinched = false
  let lastMove = 0
  const distance = (a: Screen, b: Screen) => Math.hypot(a.x - b.x, a.y - b.y)
  function cancel() {
    if (active === 'pull') handlers.releaseCue(true)
    if (active === 'orbit' || pinched) handlers.releasePeek()
    active = 'none'
  }
  canvas.addEventListener('pointerleave', () => {
    handlers.hover(null)
  })
  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    handlers.wheel(e)
  }, { passive: false })
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.buttons > 4) return
    canvas.setPointerCapture(e.pointerId)
    const p = { x: e.clientX, y: e.clientY }
    handlers.hover(null)
    points.set(e.pointerId, p)
    if (points.size > 1) {
      cancel()
      pinched = true
      return
    }
    start = p
    lastMove = e.timeStamp
    dragged = pinched = false
    if (e.altKey) active = 'none'
    else if (e.pointerType === 'mouse' && handlers.canLook(e.button)) active = 'inspect'
    else if (e.button) active = 'orbit'
    else active = handlers.begin(p.x, p.y, e.pointerType !== 'mouse')
  })
  canvas.addEventListener('pointermove', e => {
    const p = { x: e.clientX, y: e.clientY }
    const prev = points.get(e.pointerId)
    if (!prev) {
      if (e.pointerType === 'mouse' && !e.altKey) handlers.hover(p)
      return
    }
    if (!pinched && e.pointerType === 'mouse' && e.altKey) {
      // Only a captured drag moves the tip. Lifting the mouse to take a
      // second pass or reaching for the wheel must leave the spin intact.
      cancel()
      points.set(e.pointerId, p)
      if (e.buttons & 3) handlers.spin(p.x - prev.x, p.y - prev.y)
      return
    }
    if (!pinched && !dragged && distance(start, p) < (e.pointerType === 'touch' ? 5 : active === 'fine' || active === 'inspect' ? .5 : 2)) return
    points.set(e.pointerId, p)
    const dx = p.x - prev.x, dy = p.y - prev.y
    const dt = Math.max(1, e.timeStamp - lastMove)
    lastMove = e.timeStamp
    if (pinched) {
      if (points.size !== 2) return
      const peer = [...points.values()].find(v => v !== p)!
      handlers.orbit(dx / 2, dy / 2)
      handlers.zoom(Math.max(10, distance(p, peer)) / Math.max(10, distance(prev, peer)))
      return
    }
    dragged = true
    if (active === 'inspect') handlers.look(dx, dy)
    else if (active === 'orbit' || active === 'look') handlers.orbit(dx, dy)
    else if (active === 'place') handlers.place(p, false)
    else if (active === 'fine') handlers.turn(dragTurn(dx, dt, e.shiftKey, e.pointerType !== 'mouse'))
    else handlers.point(active, p.x, p.y, false, e.pointerType !== 'mouse')
  })
  canvas.addEventListener('pointerup', e => {
    if (!points.delete(e.pointerId)) return
    if (pinched || active === 'inspect' || active === 'orbit' || active === 'none' || (active === 'look' && dragged)) return cancel()
    if (active === 'place') handlers.place({ x: e.clientX, y: e.clientY }, true)
    else if (active !== 'fine' || (!dragged && e.pointerType !== 'mouse')) {
      handlers.point(active, e.clientX, e.clientY, !dragged, e.pointerType !== 'mouse')
    }
    if (active === 'pull') handlers.releaseCue(!dragged)
    active = 'none'
  })
  function release(e: PointerEvent) {
    points.delete(e.pointerId)
    if (!points.size) cancel()
  }
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('lostpointercapture', release)
  return () => {
    active = 'none'
    pinched = false
    for (const id of points.keys()) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    }
    points.clear()
  }
}

export function spinPad(pad: HTMLElement, choose: (x: number, y: number) => void) {
  function move(e: PointerEvent) {
    const rect = pad.getBoundingClientRect()
    // A second finger can dismiss the pad before this pointer is released.
    if (!rect.width || !rect.height) return
    let x = (e.clientX - rect.left - rect.width / 2) / (rect.width * .43)
    let y = (rect.top + rect.height / 2 - e.clientY) / (rect.height * .43)
    if (Math.abs(x) < .065) x = 0
    if (Math.abs(y) < .065) y = 0
    const len = Math.max(1, Math.hypot(x, y))
    choose(x / len, y / len)
  }
  pad.addEventListener('pointerdown', e => {
    pad.setPointerCapture(e.pointerId)
    move(e)
  })
  pad.addEventListener('pointermove', e => {
    if (pad.hasPointerCapture(e.pointerId)) move(e)
  })
  pad.addEventListener('dblclick', () => choose(0, 0))
}
