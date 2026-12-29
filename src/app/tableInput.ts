import { clamp, heading, towards } from '../game/aim.ts'
import type { Frame } from '../game/frame.ts'
import { legalPoint, type LayoutEditor } from '../game/practice.ts'
import type { Mode } from '../game/session.ts'
import { HALF_LENGTH, HALF_WIDTH } from '../game/table.ts'
import type { Point, Shot } from '../game/types.ts'
import type { Director } from '../render/director.ts'
import { pick, tableStep, type CameraMode } from '../render/view.ts'
import { AimKeys, controlKey, turnSide } from '../ui/aimKeys.ts'
import { el, flash, notify } from '../ui/dom.ts'
import { gestures, grabCue, powerFromPercent, spinPad, tipTravel, wheelEffect } from '../ui/gestures.ts'

interface TableActions {
  read(): {
    mode: Mode | null
    modal: boolean
    frame: Frame
    aim: Shot
    manualLift: number
    editing: LayoutEditor | null
    placing: boolean
    jump: boolean
  }
  mayShoot(): boolean
  retryEnabled(): boolean
  changeCue(shot: Shot, lift?: number): void
  adjust(direction: Point): void
  action(id: string): void
  strike(drawn?: boolean): void
  finishEditing(commit: boolean, stance?: CameraMode): void
  finishPlacement(commit: boolean, stance?: CameraMode): void
  placeAt(point: Point2D, confirm: boolean): void
  aimUI(): void
  refresh(): void
  icons(): void
}

type Point2D = { x: number, y: number }

/** Keyboard and pointer state live for one table. Always read the current
 * turn from the host, never retain a frame across a shot or room sync. */
export function bindTableInput(canvas: HTMLCanvasElement, director: Director, host: TableActions) {
  const { read, action, adjust, mayShoot, finishPlacement, finishEditing, placeAt,
    strike, retryEnabled, changeCue, icons, refresh, aimUI } = host
  const view = director.view
  const power = el<HTMLInputElement>('power'), lift = el<HTMLInputElement>('lift')
  const aimingKeys = new AimKeys()
  let activeGesture: number | null = null
  let pulling: ReturnType<typeof grabCue> = null
  let previousStance: CameraMode = 'table'

  function releaseControls(keepTurn = false) {
    if (!keepTurn) aimingKeys.cancel()
    director.crouch(false)
    releasePointers()
    activeGesture = null
    pulling = null
  }

  function camera(next?: CameraMode) {
    const { mode, editing, placing, aim } = read()
    if (!mode || next === 'home') return
    if (director.moving) {
      if (!director.canWatch) return
      if (next === 'cue') return director.watch('low')
      if (next === 'table') return director.watch('table')
      return director.watch(next ?? (director.mode === 'top' ? 'table' : 'top'))
    }
    if (editing && next === 'cue') return finishEditing(true, 'cue')
    if (placing && next === 'cue') return finishPlacement(true, 'cue')
    if (!director.view.threeD) return
    if (pulling) changeCue({ ...aim, power: pulling.power })
    if (director.mode !== 'top') previousStance = director.mode
    const stance = next ?? (director.mode === 'table' ? (editing || placing ? 'top' : 'cue') : director.mode === 'cue' ? 'top' : 'table')
    const keepTurn = mayShoot() && !placing && stance !== 'top' && director.mode !== 'top' && stance !== director.mode
    if (keepTurn) {
      const delta = aimingKeys.stance(stance === 'cue', performance.now())
      if (delta) turn(delta)
    }
    releaseControls(keepTurn)
    if (director.mode !== 'cue' && stance === 'cue' && mayShoot()) {
      const line = read().aim.direction
      const standing = director.standingLine(line)
      if (standing !== line) adjust(standing)
    }
    // A trip to the overhead view is observational until the player
    // deliberately picks a line or turns. Keep any walk around the table.
    const inspectFromAbove = stance === 'top' || (director.mode === 'top' && stance === 'table')
    director.camera(stance, !inspectFromAbove)
    icons()
    aimUI()
  }
  function setSpin(x: number, y: number) {
    const len = Math.max(1, Math.hypot(x, y))
    changeCue({ ...read().aim, side: x / len, vertical: y / len })
  }
  function turn(delta: number) {
    if (director.moving) return director.walk(delta)
    const { aim, editing } = read()
    if (editing) return director.orbit(-delta / .006, 0)
    if (director.mode === 'top' && mayShoot()) director.align()
    if (director.mode === 'table' && mayShoot()) {
      delta = director.align(delta)
      if (!delta) return
    }
    const d = aim.direction
    adjust(heading(Math.atan2(d.z, d.x) + delta))
  }
  function updatePower(percent: number) {
    changeCue({ ...read().aim, power: powerFromPercent(percent) })
    if (!director.view.threeD) flash('readout', 'Power · ' + power.value + '%')
  }

  function animateTurning(now: number) {
    if (!aimingKeys.active) return
    const { modal, editing } = read()
    if (modal || (!mayShoot() && !editing && !director.canWatch)) aimingKeys.cancel()
    const delta = aimingKeys.advance(now)
    if (delta) turn(delta)
    return aimingKeys.motion
  }

  function changeTurning(e: KeyboardEvent) {
    const key = controlKey(e)
    if (e.repeat || (!turnSide(key) && key !== 'shift')) return
    const now = performance.now()
    const at = e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now
    const delta = aimingKeys.change(key, e.type === 'keydown', e.shiftKey, director.cueView && !director.moving, at)
    if (delta) turn(delta)
    if (aimingKeys.active) director.invalidate()
  }

  function keyboard(e: KeyboardEvent) {
    const { mode, modal, aim, placing, editing } = read()
    if (e.ctrlKey || e.metaKey || e.altKey || modal) return
    const key = controlKey(e)
    if (!mode) {
      if (!el('home').hidden && (key === 'arrowdown' || key === 'arrowup')) {
        e.preventDefault()
        const choices = Array.from(el('menu').querySelectorAll('button'))
        const i = choices.findIndex(b => b === document.activeElement)
        const next = key === 'arrowdown' ? i + 1 : i < 0 ? choices.length - 1 : i - 1
        choices[(next + choices.length) % choices.length].focus()
      }
      return
    }
    if (e.target === el('words')) {
      if (key === 'escape') action('chat')
      return
    }
    if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return
    if (e.target instanceof HTMLInputElement && key.startsWith('arrow')) return
    if (key === 'shift') return changeTurning(e)
    if (editing && key.startsWith('arrow')) {
      e.preventDefault()
      const i = editing.selected
      if (i === null || !editing.balls[i].active) return
      const step = e.shiftKey ? .25 : 1
      const dx = Number(key === 'arrowright') - Number(key === 'arrowleft')
      const dy = Number(key === 'arrowdown') - Number(key === 'arrowup')
      const next = tableStep(director.view, editing.balls[i], dx, dy, step / 1000)
      if (!next || !editing.position(i, next)) return flash('readout', 'Blocked', 750)
      director.hover(null)
      aimUI()
      flash('readout', step + ' mm', 750)
      return
    }
    if (e.repeat && !(key.startsWith('arrow') && document.activeElement === el('tip'))) return
    switch (key) {
      case 'escape':
        if (!el('more').hidden) action('more')
        else if (placing && !el('placement').hidden) finishPlacement(false)
        else if (!el('spin-panel').hidden) action('spin')
        else if (editing) action('cancel-edit')
        else action('menu')
        break
      case 'v': camera(); break
      case 't': camera(director.mode === 'top' ? (director.moving ? 'table' : previousStance) : 'top'); break
      case 'c': if (mayShoot()) setSpin(0, 0); break
      case 'w': camera('cue'); break
      case 'x':
        if (!placing && !editing) director.crouch(true)
        break
      case 's': camera('table'); break
      case 'a': case 'd':
        if (mayShoot() || editing || director.canWatch) changeTurning(e)
        break
      case 'p': action('reposition'); break
      case 'g': action('guides'); break
      case 'm': action('audio'); break
      case 'r':
        if (e.shiftKey && retryEnabled()) action('retry')
        else if (director.canWatch) { aimingKeys.cancel(); director.watch('reset') }
        else camera(director.cueView ? 'cue' : 'table')
        break
      case 'delete': case 'backspace':
        if (editing) action('remove')
        else if (key === 'backspace') action('retry')
        break
      case ' ':
        if (director.canSkip) director.skip()
        else if (director.cueView || !director.view.threeD || placing) strike()
        else if (mayShoot()) notify('Press W to aim', 900)
        break
      case 'enter':
        if (editing) finishEditing(true)
        else if (placing) finishPlacement(true)
        else if (director.cueView || !director.view.threeD) strike()
        break
      case 'arrowup': case 'arrowdown': case 'arrowleft': case 'arrowright': {
        if (!mayShoot() && !director.canWatch) return
        const sign = (key === 'arrowup' || key === 'arrowright') ? 1 : -1
        const horizontal = key === 'arrowleft' || key === 'arrowright'
        if (!director.moving && document.activeElement === el('tip')) {
          setSpin(aim.side + (horizontal ? sign * .04 : 0), aim.vertical + (horizontal ? 0 : sign * .04))
        } else if (horizontal) changeTurning(e)
        else if (director.view.threeD) camera(sign > 0 ? 'cue' : 'table')
        else updatePower(aim.power * 100 + sign * (e.shiftKey ? .1 : .5))
        break
      }
      default: return
    }
    e.preventDefault()
  }

  document.addEventListener('keydown', keyboard)
  document.addEventListener('keyup', e => {
    if (controlKey(e) === 'x') director.crouch(false)
    else changeTurning(e)
  })
  window.addEventListener('blur', () => {
    const original = pulling?.power
    releaseControls()
    director.releasePeek()
    if (original !== undefined && mayShoot()) updatePower(original * 100)
  })
  power.addEventListener('input', () => updatePower(Number(power.value)))
  lift.addEventListener('input', () => {
    changeCue(read().aim, Number(lift.value) * Math.PI / 180)
  })
  for (const slider of [power, lift]) slider.addEventListener('pointerup', () => slider.blur())
  spinPad(el('tip'), setSpin)
  const releasePointers = gestures(canvas, {
    place: placeAt,
    hover(cursor) {
      const { editing, placing, modal } = read()
      if (editing && cursor && !modal) {
        const i = editing.next
        const p = view.point(cursor.x, cursor.y)
        return director.hover(p && i !== null ? p : null, !!p && i !== null && legalPoint(editing.balls, i, p))
      }
      if (!cursor || !mayShoot()) return director.hover(null)
      if (placing) return placeAt(cursor, false)
      director.hover(null)
    },
    canLook(button) {
      const { mode, modal, editing, placing, jump } = read()
      return !!mode && !modal && view.threeD && (director.mode === 'table' || director.cueView) &&
        (director.moving ? button === 0 : !editing && !placing && !jump)
    },
    look(dx, dy) { director.look(dx, dy) },
    releasePeek: () => director.releasePeek(),
    begin(x, y, coarse) {
      const { mode, modal, editing, placing, jump, aim, frame } = read()
      activeGesture = null
      if (!mode || modal) return 'none'
      el('spin-panel').hidden = true
      if (director.moving || jump) return 'orbit'
      const b = pick(view, editing?.balls ?? frame.balls, x, y, coarse ? 11 : 4)
      if (editing) {
        activeGesture = b?.i ?? editing.next
        if (b) {
          editing.select(b.i)
          refresh()
        }
        return activeGesture === null ? 'orbit' : 'edit'
      }
      if (!mayShoot()) return 'orbit'
      if (placing) return 'place'
      if (director.mode === 'table') return 'look'
      if (!b && director.cueView) {
        pulling = grabCue(view, frame.balls[0], aim, x, y, coarse)
        if (pulling) return 'pull'
      }
      const cloth = view.point(x, y, 0)
      if (!director.cueView && (!cloth || Math.abs(cloth.x) > HALF_LENGTH || Math.abs(cloth.z) > HALF_WIDTH)) return 'orbit'
      return director.cueView ? 'fine' : 'aim'
    },
    point(kind, x, y, tap, coarse) {
      const { modal, frame, editing } = read()
      if (kind === 'pull' && pulling && mayShoot()) {
        const distance = (x - pulling.x) * pulling.ux + (y - pulling.y) * pulling.uy
        pulling.distance = distance
        updatePower(distance / pulling.travel * 100)
        return
      }
      const p = view.point(x, y, kind === 'look' ? 0 : undefined)
      if (director.moving || modal || !p) return
      if (kind === 'edit' && editing) {
        if (activeGesture === null) {
          if (tap) notify('Select a ball, then tap the cloth')
          return
        }
        const hit = pick(view, editing.balls, x, y, coarse ? 11 : 4)
        if (tap && hit?.i === activeGesture) return
        const changed = editing.position(activeGesture, p)
        if (!changed && tap) notify('Choose a clear spot')
        if (changed) refresh()
      } else if ((kind === 'look' || kind === 'aim' || kind === 'fine') && mayShoot()) {
        const white = frame.balls[0]
        const b = tap ? pick(view, frame.balls, x, y, coarse ? 7 : .6) : null
        if (b?.i === 0 || (!b && (Math.abs(p.x) > HALF_LENGTH || Math.abs(p.z) > HALF_WIDTH))) return
        if (Math.hypot(p.x - white.x, p.z - white.z) > .018) {
          director.align()
          adjust(towards(white, b ?? p))
        }
      }
    },
    wheel(e) {
      const { mode, modal, editing, placing, aim, manualLift } = read()
      if (!mode || modal) return
      const cue = !placing && mayShoot() && (director.cueView || !view.threeD)
      const zoom = editing || director.mode === 'top' || director.moving
      const change = wheelEffect(e, cue ? 'cue' : zoom ? 'camera' : 'ignore')
      if (!change) return
      el('turn').hidden = true
      if (change.kind === 'lift') {
        // The requested angle can reach zero. The shaft still clears the rail
        // and any intervening balls, as on the touch elevation slider.
        const angle = clamp((change.radians > 0 ? aim.elevation : manualLift) + change.radians, 0, Math.PI / 4)
        changeCue(aim, angle)
        flash('readout', el('lift-value').textContent!, 850)
      } else if (change.kind === 'power') {
        updatePower(aim.power * 100 + change.percent)
        if (e.shiftKey && view.threeD && mode !== 'free') flash('readout', power.value + '%', 850)
      } else director.magnify(change.factor)
    },
    spin(dx, dy) {
      const { placing, aim } = read()
      if (mayShoot() && !placing && (director.cueView || !view.threeD) && (dx || dy)) setSpin(aim.side + dx * tipTravel, aim.vertical - dy * tipTravel)
    },
    releaseCue(cancel) {
      if (!pulling) return
      const { distance, power } = pulling
      pulling = null
      if (cancel || distance < 7 || !mayShoot()) updatePower(power * 100)
      else {
        aimUI()
        strike(true)
      }
    },
    turn,
    orbit(dx, dy) {
      const { mode, modal } = read()
      if (!mode || modal || !view.threeD) return
      const old = director.mode
      director.orbit(dx, dy)
      if (old !== director.mode) icons()
    },
    zoom(factor) {
      const { mode, modal } = read()
      if (mode && !modal) director.magnify(factor)
    }
  })

  return {
    camera, setSpin, advance: animateTurning, release: releaseControls,
    get pulling() { return pulling },
    reset() {
      releaseControls()
      previousStance = 'table'
    }
  }
}
