import { clamp } from '../game/aim.ts'
import { shaftDirection } from '../game/bridge.ts'
import { RADIUS, TIP_OFFSET } from '../game/table.ts'
import type { Ball, Shot } from '../game/types.ts'
import type { View } from '../render/view.ts'

export type Gesture = 'place' | 'edit' | 'aim' | 'fine' | 'inspect' | 'target' | 'orbit' | 'look' | 'pull' | 'none'
type Screen = { x: number; y: number }
interface Handlers {
  begin: (x: number, y: number, coarse: boolean) => Gesture
  point: (action: Gesture, x: number, y: number, tap: boolean, coarse: boolean) => void
  turn: (delta: number) => void
  orbit: (dx: number, dy: number) => void
  canLook: (button: number) => boolean
  look: (dx: number, dy: number) => void
  cameraDrag: (held: boolean) => void
  zoom: (factor: number) => void
  wheel: (e: WheelEvent) => void
  spin: (dx: number, dy: number) => void
  hover: (p: Screen | null) => void
  place: (p: Screen, confirm: boolean, event?: PointerEvent) => void
  releasePeek: () => void
  releaseCue: (cancel: boolean, event?: PointerEvent) => void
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

/** Shift reveals power in figures. Only camera zoom uses a finer wheel
 * step. A 120-pixel detent still moves the bridge by 0.024 radians. */
export function wheelEffect(event: WheelInput, target: 'cue' | 'camera' | 'ignore'): WheelEffect | null {
  const pixels = wheelPixels(event.deltaY, event.deltaMode)
  if (!pixels || target === 'ignore') return null
  const step = event.shiftKey ? .1 : 1
  if (target === 'camera') return { kind: 'zoom', factor: Math.exp(-pixels * .001 * step) }
  if (event.altKey) return { kind: 'lift', radians: -pixels * .0002 }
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
  const { elevation } = shot
  const d = shaftDirection(shot.direction, shot.side, elevation)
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
  const a = shaft(.049, side + .0047), b = shaft(.105, side + .0049)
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
    handlers.cameraDrag(false)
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
    points.set(e.pointerId, p)
    if (points.size > 1) {
      handlers.hover(null)
      if (!pinched) cancel()
      pinched = true
      return
    }
    start = p
    lastMove = e.timeStamp
    dragged = pinched = false
    if (e.altKey) active = 'none'
    else if (e.pointerType === 'mouse' && handlers.canLook(e.button)) {
      active = !e.button && e.shiftKey ? 'target' : 'inspect'
    }
    else if (e.button) active = 'orbit'
    else active = handlers.begin(p.x, p.y, e.pointerType !== 'mouse')
    if (active !== 'place') handlers.hover(null)
  })
  function move(e: PointerEvent) {
    const ending = e.type === 'pointerup'
    const p = { x: e.clientX, y: e.clientY }
    const prev = points.get(e.pointerId)
    if (!prev) {
      if (!ending && e.pointerType === 'mouse' && !e.altKey) handlers.hover(p)
      return
    }
    if (!ending && e.pointerType === 'mouse' && !e.buttons) {
      release(e)
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
      return
    }
    const dx = p.x - prev.x, dy = p.y - prev.y
    if (!pinched && e.pointerType === 'mouse' && e.altKey) {
      // Only a captured drag moves the tip. Lifting the mouse to take a
      // second pass or reaching for the wheel must leave the spin intact.
      cancel()
      points.set(e.pointerId, p)
      const spin = ending ? e.button === 0 || e.button === 2 : e.buttons & 3
      if (spin && (dx || dy)) handlers.spin(dx, dy)
      return
    }
    if (!dx && !dy) return
    // Shift-click is an explicit line pick. Even a short drag is a look
    // and cannot turn the player's cue when the button is released.
    if (active === 'target') active = 'inspect'
    if (!pinched && !dragged && distance(start, p) < (e.pointerType === 'touch' ? 5 : active === 'fine' || active === 'inspect' ? .5 : 2)) return
    points.set(e.pointerId, p)
    const dt = Math.max(1, e.timeStamp - lastMove)
    lastMove = e.timeStamp
    if (pinched) {
      if (points.size !== 2) return
      handlers.cameraDrag(true)
      const peer = [...points.values()].find(v => v !== p)!
      handlers.orbit(dx / 2, dy / 2)
      handlers.zoom(Math.max(10, distance(p, peer)) / Math.max(10, distance(prev, peer)))
      return
    }
    if (!dragged && (active === 'inspect' || active === 'orbit' || active === 'look' || active === 'fine')) {
      handlers.cameraDrag(true)
    }
    dragged = true
    if (active === 'inspect') handlers.look(dx, dy)
    else if (active === 'orbit' || active === 'look') handlers.orbit(dx, dy)
    else if (active === 'fine') handlers.turn(dragTurn(dx, dt, e.shiftKey, e.pointerType !== 'mouse'))
    else if (!ending && active === 'place') handlers.place(p, false)
    else if (!ending && active !== 'none') handlers.point(active, p.x, p.y, false, e.pointerType !== 'mouse')
  }
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', e => {
    if (!points.has(e.pointerId)) return
    // A busy frame can coalesce the entire drag into the up event. Apply
    // relative travel first, then commit absolute targets exactly once.
    move(e)
    if (pinched) return release(e)
    handlers.cameraDrag(false)
    points.delete(e.pointerId)
    const kind = active
    active = 'none'
    if (kind === 'orbit') return handlers.releasePeek()
    if (kind === 'place') return handlers.place({ x: e.clientX, y: e.clientY }, true, e)
    if (kind === 'pull' && !dragged) return handlers.releaseCue(true)
    if (kind === 'none' || kind === 'inspect' || (kind === 'look' && dragged) ||
      (kind === 'fine' && (dragged || e.pointerType === 'mouse'))) return
    handlers.point(kind, e.clientX, e.clientY, !dragged, e.pointerType !== 'mouse')
    if (kind === 'pull') handlers.releaseCue(false, e)
  })
  function release(e: PointerEvent) {
    if (!points.delete(e.pointerId) || points.size >= 2) return
    cancel()
    pinched = false
  }
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('lostpointercapture', release)
  return () => {
    handlers.cameraDrag(false)
    if (active === 'orbit' || pinched) handlers.releasePeek()
    active = 'none'
    pinched = false
    for (const id of points.keys()) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    }
    points.clear()
  }
}

export function spinPad(pad: HTMLElement, choose: (x: number, y: number) => void) {
  let pointer: number | null = null
  function release() {
    const id = pointer
    pointer = null
    if (id !== null && pad.hasPointerCapture(id)) pad.releasePointerCapture(id)
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== pointer) return
    if (e.type === 'pointermove' && e.pointerType === 'mouse' && !e.buttons) return release()
    const rect = pad.getBoundingClientRect()
    // A second finger can dismiss the pad before this pointer is released.
    if (!rect.width || !rect.height) return release()
    let x = (e.clientX - rect.left - rect.width / 2) / (rect.width * .43)
    let y = (rect.top + rect.height / 2 - e.clientY) / (rect.height * .43)
    if (Math.abs(x) < .065) x = 0
    if (Math.abs(y) < .065) y = 0
    const len = Math.max(1, Math.hypot(x, y))
    choose(x / len, y / len)
  }
  pad.addEventListener('pointerdown', e => {
    if (pointer !== null) return
    pad.setPointerCapture(e.pointerId)
    pointer = e.pointerId
    move(e)
  })
  pad.addEventListener('pointermove', move)
  function end(e: PointerEvent) {
    if (e.pointerId !== pointer) return
    if (e.type === 'pointerup') move(e)
    release()
  }
  pad.addEventListener('pointerup', end)
  pad.addEventListener('pointercancel', end)
  pad.addEventListener('lostpointercapture', end)
  pad.addEventListener('dblclick', () => choose(0, 0))
  return release
}
