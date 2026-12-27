export type Gesture = 'place' | 'edit' | 'aim' | 'fine' | 'orbit' | 'none'
type Screen = { x: number; y: number }
interface Handlers {
  begin: (x: number, y: number, coarse: boolean) => Gesture
  point: (action: Gesture, x: number, y: number, tap: boolean, coarse: boolean) => void
  turn: (delta: number) => void
  orbit: (dx: number, dy: number) => void
  zoom: (factor: number) => void
}

/** Do not apply a tap until release. A second finger can take over without moving the white. */
export function gestures(canvas: HTMLCanvasElement, handlers: Handlers) {
  const points = new Map<number, Screen>()
  let active: Gesture = 'none'
  let start: Screen = { x: 0, y: 0 }
  let dragged = false, pinched = false
  const distance = (a: Screen, b: Screen) => Math.hypot(a.x - b.x, a.y - b.y)
  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    handlers.zoom(Math.exp(-Math.sign(e.deltaY) * .10))
  }, { passive: false })
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.buttons > 4) return
    canvas.setPointerCapture(e.pointerId)
    const p = { x: e.clientX, y: e.clientY }
    points.set(e.pointerId, p)
    if (points.size > 1) {
      pinched = true
      return
    }
    start = p
    dragged = pinched = false
    if (e.button || e.altKey) active = 'orbit'
    else if (e.shiftKey) active = 'fine'
    else active = handlers.begin(p.x, p.y, e.pointerType !== 'mouse')
  })
  canvas.addEventListener('pointermove', e => {
    const prev = points.get(e.pointerId)
    if (!prev) return
    const p = { x: e.clientX, y: e.clientY }
    points.set(e.pointerId, p)
    const dx = p.x - prev.x, dy = p.y - prev.y
    if (pinched) {
      if (points.size !== 2) return
      const peer = [...points.values()].find(v => v !== p)!
      handlers.orbit(dx / 2, dy / 2)
      handlers.zoom(Math.max(10, distance(p, peer)) / Math.max(10, distance(prev, peer)))
      return
    }
    if (!dragged && distance(start, p) < (e.pointerType === 'touch' ? 5 : 2)) return
    dragged = true
    if (active === 'orbit') handlers.orbit(dx, dy)
    else if (active === 'fine') handlers.turn(dx * (e.shiftKey ? .00011 : .00085))
    else handlers.point(active, p.x, p.y, false, e.pointerType !== 'mouse')
  })
  canvas.addEventListener('pointerup', e => {
    if (!points.delete(e.pointerId) || pinched || active === 'orbit' || active === 'none') return
    if (active !== 'fine' || (!dragged && !e.shiftKey)) {
      handlers.point(active, e.clientX, e.clientY, !dragged, e.pointerType !== 'mouse')
    }
    active = 'none'
  })
  function release(e: PointerEvent) {
    points.delete(e.pointerId)
    if (!points.size) active = 'none'
  }
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('lostpointercapture', release)
}

export function spinPad(pad: HTMLElement, choose: (x: number, y: number) => void) {
  function move(e: PointerEvent) {
    const rect = pad.getBoundingClientRect()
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
