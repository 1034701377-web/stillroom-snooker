import { Replay, type Stroke } from '../game/replay.ts'
import type { Ball, Point, Shot } from '../game/types.ts'
import type { Foley } from '../audio/foley.ts'
import { rotationsFor } from '../physics/index.ts'
import { clamp } from '../game/aim.ts'
import type { CameraMode, Picture, View } from './view.ts'
import { createPlan } from './plan.ts'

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
  private entering = 0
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
    this.entering = mode === 'cue' && !this.cueView ? performance.now() : 0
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
      if (this.mode === 'top') this.mode = 'table'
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
    this.entering = 0
    this.show(stroke.before.balls, stroke.shot, .018, this.cueView || !this.view.threeD, false)
    this.replay = new Replay(stroke)
    this.finish = done
    this.struck = false
    this.skippable = false
    this.started = performance.now() - (drawn ? 180 : 0)
    this.invalidate()
  }

  pause(paused: boolean) {
    if (!this.replay) return
    if (paused && !this.pausedAt) {
      this.pausedAt = performance.now()
      this.sound.silenceRoll()
    }
    if (!paused && this.pausedAt) {
      this.started += performance.now() - this.pausedAt
      this.pausedAt = 0
      this.invalidate()
    }
  }

  stop(letRing = false) {
    this.replay = this.finish = undefined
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
    const scene = this.picture
    const pose = scene.pose
    scene.cueDots = this.cueDots
    if (this.replay) {
      const replay = this.replay
      const { shot, before, sim } = replay.stroke
      const t = ((this.pausedAt || now) - this.started - 255) / 1000
      if (t < 0) {
        const retreat = .044 + .245 * shot.power
        const p = clamp(1 + (t + .075) / .18, 0, 1)
        scene.pullback = t < -.075 ? .018 + (retreat - .018) * p * p * (3 - 2 * p)
          : retreat * (1 - (1 + t / .075) ** 2)
      } else {
        if (!this.struck && t < .24) this.sound.strike(shot, this.pan(before.balls[0]))
        this.struck = true
        replay.at(t, index => {
          const event = sim.events[index]
          this.sound.impact(event, this.pan(replay.balls[event.i]))
        })
        scene.balls = replay.balls
        scene.rotations = replay.rotations
        if (t >= .14) scene.shot = null
        if (scene.shot) {
          scene.pullback = -.047 * Math.sin(Math.min(1, t / .072) * Math.PI / 2) + .21 * (t / .14) ** 4
        }
        if (t >= sim.duration) return this.skip(true)
        if (t >= .16 && this.cueView) {
          // Keep the shot line and fixed anchor. The rig glides up without
          // chasing the white or switching to its distant follow camera.
          this.camera('table', true)
          this.changed()
        }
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
    pose.zoom = this.zoom
    pose.azimuth = this.azimuth
    pose.peek = this.aimOffsetYaw
    pose.crouchInspect = this.crouchInspect
    const lift = this.angleShot?.elevation ?? 0
    pose.tilt = this.cueView ? Math.max(.213 + this.aimOffsetPitch, lift + .085)
      : this.crouchInspect ? .18 : this.tilt
    let display = scene
    if (this.entering && scene.shot) {
      const k = clamp((now - this.entering) / 190, 0, 1)
      if (k < 1) this.invalidate()
      else this.entering = 0
      display = { ...scene, pullback: scene.pullback + .19 * (1 - k) ** 2 }
    }
    if (this.centering && scene.shot) {
      const { start, side, vertical } = this.centering
      const k = clamp(1 - (now - start) / 110, 0, 1) ** 2
      if (k > 0) this.invalidate()
      else this.centering = undefined
      display = { ...display, shot: { ...scene.shot, side: side * k, vertical: vertical * k } }
    }
    if (this.view.draw(display, now)) this.invalidate()
  }
}
