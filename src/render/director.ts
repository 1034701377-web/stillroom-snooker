import { Replay, type Stroke } from '../game/replay.ts'
import type { Ball, Point, Shot } from '../game/types.ts'
import type { Foley } from '../audio/foley.ts'
import { rotationsFor } from '../physics/index.ts'
import { clamp } from '../game/aim.ts'
import type { CameraMode, Picture, View } from './view.ts'
import { createPlan } from './plan.ts'
import { contactMs, cueMotion, deliveryMs, lowerMs, readyGap, riseMs, smooth, standMs } from './stroke.ts'

export async function openTable(canvas: HTMLCanvasElement): Promise<View> {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' })
  if (!context) return createPlan(canvas)
  const { createScene } = await import('./scene.ts')
  return createScene(canvas, context)
}

// Integrate two continuous velocity ramps. A nudge must stay smaller than
// a pot's margin at distance. A sustained hold must still cross the table.
export function heldTurn(seconds: number, crouched: boolean, fine: boolean) {
  const t = Math.max(0, seconds - .08)
  function ramp(start: number, duration: number) {
    const local = Math.max(0, t - start), u = Math.min(1, local / duration)
    return duration * u ** 3 * (1 - u / 2) + Math.max(0, local - duration)
  }
  if (fine) return .0025 * t + .0045 * ramp(.12, .55)
  if (crouched) return .005 * t + .042 * ramp(.035, .32) + .51 * ramp(.26, .66)
  return .096 * t + .4 * ramp(.03, .3) + 1.12 * ramp(.19, .49)
}

/** One draw per visible change. The idle table and menus never poll the renderer. */
export class Director {
  mode: CameraMode = 'home'
  zoom = 1
  cueDots = false
  private azimuth = 0
  private tilt = .47
  private crouchInspect = false
  private returning = 0
  private stanceAt = 0
  private lowering = false
  private lifting?: Shot
  private cueMotion?: (t: number) => number
  private fromCue = false
  private pausedMs = 0
  private centering?: { start: number, side: number, vertical: number }
  private aimOffsetYaw = 0
  private aimOffsetPitch = 0
  private frameId = 0
  private replay?: Replay
  private started = 0
  private pausedAt = 0
  private struck = false
  private skippable = false
  private finish?: () => void
  private angleShot?: Shot
  private picture!: Picture

  constructor(readonly view: View, private readonly sound: Foley, private readonly changed: () => void) {
    view.resize()
    window.addEventListener('resize', () => {
      view.resize()
      this.invalidate()
    })
  }

  get moving() { return !!this.replay }
  get canSkip() { return this.moving && this.skippable && !this.pausedAt }
  get cueView() { return this.mode === 'cue' }

  camera(mode: CameraMode, reset = false) {
    this.lowering = mode === 'cue' && !this.cueView
    this.lifting = this.cueView && mode === 'table' && !this.moving
      ? this.picture?.shot ?? undefined : undefined
    if (mode !== this.mode || this.crouchInspect) this.stanceAt = performance.now()
    this.mode = !this.view.threeD && mode !== 'home' ? 'top' : mode
    this.zoom = 1
    this.returning = 0
    this.crouchInspect = false
    this.aimOffsetYaw = this.aimOffsetPitch = 0
    if (reset) {
      this.azimuth = 0
      this.tilt = .47
    }
    this.invalidate()
  }

  crouch() {
    if (this.mode !== 'table' || this.moving) return
    this.crouchInspect = !this.crouchInspect
    this.stanceAt = performance.now()
    this.invalidate()
  }

  align() {
    const angle = this.azimuth
    this.azimuth = 0
    this.invalidate()
    return angle
  }

  hover(p: Point | null, legal?: boolean) {
    if (this.moving || (!p && !this.picture.hoverPoint)) return
    this.picture.hoverPoint = p
    this.picture.hoverLegal = legal
    this.invalidate()
  }

  releasePeek() {
    if (!this.cueView || !(this.aimOffsetYaw || this.aimOffsetPitch)) return
    this.returning = performance.now()
    this.invalidate()
  }

  orbit(dx: number, dy: number) {
    if (!this.view.threeD) return
    if (this.cueView) {
      if (this.moving) return
      this.returning = 0
      this.aimOffsetYaw = clamp(this.aimOffsetYaw + dx * .001, -.18, .18)
      this.aimOffsetPitch = clamp(this.aimOffsetPitch + dy * .001, -.06, .19)
    } else {
      if (this.mode === 'top') {
        this.mode = 'table'
        this.stanceAt = performance.now()
      }
      this.azimuth -= dx * .006
      this.tilt = clamp(this.tilt + dy * .003, .24, .78)
    }
    this.invalidate()
  }

  magnify(factor: number) {
    this.zoom = clamp(this.zoom * factor, this.cueView ? .62 : .82, this.cueView ? 2.8 : 2.3)
    this.invalidate()
  }

  show(balls: Ball[], direction: Shot, pullback: number, visible: boolean, guides: boolean,
    { anchor, selected = null, showPower3D = false, editing = false }: {
      anchor?: Ball, selected?: number | null, showPower3D?: boolean, editing?: boolean
    } = {}) {
    if (this.replay) return
    const previous = this.picture?.shot
    if (!visible || !showPower3D || direction.side || direction.vertical) this.centering = undefined
    else if (previous && (previous.side || previous.vertical)) {
      this.centering = { start: performance.now(), side: previous.side, vertical: previous.vertical }
    }
    this.angleShot = direction
    this.picture = {
      pose: { mode: this.mode, direction: direction.direction, cue: balls[0], azimuth: 0, tilt: 0, zoom: this.zoom, anchor, editing },
      balls, rotations: rotationsFor(balls), shot: visible ? direction : null, pullback, guides, movingCue: !!anchor, selected, showPower3D
    }
    this.invalidate()
  }

  start(stroke: Stroke, done: () => void, drawn = false) {
    this.stop()
    this.crouchInspect = false
    this.lowering = false
    this.lifting = undefined
    this.fromCue = this.cueView
    this.cueMotion = cueMotion(stroke.before.balls, stroke.shot)
    this.show(stroke.before.balls, stroke.shot, readyGap(stroke.shot.power), this.fromCue || !this.view.threeD, false)
    this.replay = new Replay(stroke)
    this.finish = done
    this.struck = false
    this.skippable = false
    this.started = performance.now() - (drawn ? contactMs - deliveryMs : 0)
    this.invalidate()
  }

  pause(paused: boolean) {
    if (!this.replay) return
    if (paused && !this.pausedAt) {
      this.pausedAt = performance.now()
      this.sound.silenceRoll()
    }
    if (!paused && this.pausedAt) {
      const delay = performance.now() - this.pausedAt
      this.started += delay
      this.stanceAt += delay
      this.pausedMs += delay
      this.pausedAt = 0
      this.invalidate()
    }
  }

  stop(letRing = false) {
    this.replay = this.finish = undefined
    this.cueMotion = undefined
    if (this.pausedAt) this.pausedMs += performance.now() - this.pausedAt
    this.pausedAt = 0
    if (letRing) this.sound.silenceRoll()
    else this.sound.stop()
  }

  skip(naturalEnd = false) {
    const done = this.finish
    if (this.cueView && this.moving) this.camera('table', true)
    this.stop(naturalEnd)
    done?.()
  }

  invalidate() {
    if (!this.frameId) this.frameId = requestAnimationFrame(this.draw)
  }

  private pan(ball: Ball) {
    return clamp((this.view.project(ball).x / innerWidth - .5) * 1.6, -.9, .9)
  }

  private draw = (now: number) => {
    this.frameId = 0
    if (!this.picture) return
    if (this.pausedAt) now = this.pausedAt
    const scene = this.picture
    const pose = scene.pose
    scene.cueDots = this.cueDots
    if (this.replay) {
      const replay = this.replay
      const { shot, before, sim } = replay.stroke
      const ms = now - this.started - contactMs
      const t = ms / 1000
      scene.rolling = ms >= riseMs + standMs && !this.pausedAt
      if (scene.shot) scene.pullback = this.cueMotion!(t)
      if (t >= 0) {
        if (!this.struck && t < .24) this.sound.strike(shot, this.pan(before.balls[0]))
        this.struck = true
        replay.at(t, index => {
          const event = sim.events[index]
          this.sound.impact(event, this.pan(replay.balls[event.i]))
        })
        scene.balls = replay.balls
        scene.rotations = replay.rotations
        if (ms >= riseMs && this.cueView) {
          // Keep the shot line and fixed anchor. The rig glides up without
          // chasing the white or switching to its distant follow camera.
          this.camera('table', true)
          this.stanceAt = this.started + contactMs + riseMs
          this.changed()
        }
        if (this.fromCue) scene.carry = smooth((ms - riseMs) / (standMs * .86))
        if (ms >= (this.fromCue ? riseMs + standMs * .86 : 150)) scene.shot = null
        if (t >= sim.duration && (!this.fromCue || ms >= riseMs + standMs)) return this.skip(true)
        if (t >= .8 && !this.skippable) {
          this.skippable = true
          this.changed()
        }
        if (!this.pausedAt) this.sound.roll(sim.frames, t, this.pan(replay.balls[0]))
      }
      if (!this.pausedAt) this.invalidate()
    }
    if (this.returning) {
      const k = Math.exp(-Math.max(0, now - this.returning) / 85)
      this.aimOffsetYaw *= k
      this.aimOffsetPitch *= k
      if (Math.abs(this.aimOffsetYaw) + Math.abs(this.aimOffsetPitch) < .0001) {
        this.returning = this.aimOffsetYaw = this.aimOffsetPitch = 0
      } else {
        this.returning = now
        this.invalidate()
      }
    }
    pose.mode = this.mode
    pose.stanceMs = Math.max(0, now - this.stanceAt)
    pose.zoom = this.zoom
    pose.azimuth = this.azimuth
    pose.peek = this.aimOffsetYaw
    pose.crouchInspect = this.crouchInspect
    const lift = this.angleShot?.elevation ?? 0
    pose.tilt = this.cueView ? Math.max(.188 + this.aimOffsetPitch, lift + .085)
      : this.crouchInspect ? .18 : this.tilt
    let display = scene
    if (!this.replay && this.lowering && scene.shot) {
      const remaining = 1 - smooth(pose.stanceMs / lowerMs)
      if (remaining > 0) {
        this.invalidate()
        display = { ...scene, carry: remaining, guides: scene.guides && remaining < .06,
          showPower3D: scene.showPower3D && remaining < .06, pullback: scene.pullback + .095 * remaining }
      } else this.lowering = false
    } else if (!this.replay && this.lifting && !pose.editing && !scene.movingCue) {
      const carry = smooth(pose.stanceMs / (standMs * .86))
      if (carry < 1) {
        this.invalidate()
        display = { ...scene, shot: this.lifting, carry, pullback: scene.pullback + .095 * carry }
      } else this.lifting = undefined
    }
    if (this.centering && scene.shot) {
      const { start, side, vertical } = this.centering
      const k = clamp(1 - (now - start) / 110, 0, 1) ** 2
      if (k > 0) this.invalidate()
      else this.centering = undefined
      display = { ...display, shot: { ...scene.shot, side: side * k, vertical: vertical * k } }
    }
    if (this.view.draw(display, now - this.pausedMs) && !this.pausedAt) this.invalidate()
  }
}
