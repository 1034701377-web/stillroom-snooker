import { Replay, type Stroke } from '../game/replay.ts'
import type { Ball, Point, Shot } from '../game/types.ts'
import type { Foley } from '../audio/foley.ts'
import { rotationsFor } from '../physics/index.ts'
import { clamp, heading } from '../game/aim.ts'
import type { CameraMode, Picture, Pose, View } from './view.ts'
import { createPlan } from './plan.ts'
import { contactMs, cueMotion, deliveryMs, lowerMs, normalPitch, readyGap, riseMs, sightPitch, smooth, standMs } from './stroke.ts'

export async function openTable(canvas: HTMLCanvasElement): Promise<View> {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' })
  if (!context) return createPlan(canvas)
  const { createScene } = await import('./scene.ts')
  return createScene(canvas, context)
}

/** One draw per visible change. The idle table and menus never poll the renderer. */
export class Director {
  mode: CameraMode = 'home'
  cueDots = false
  private viewZoom = 1
  private topZoom = 1
  private azimuth = 0
  private tilt = .47
  private crouchInspect: false | 'held' | 'low' = false
  private returning = 0
  private stanceAt = 0
  private lowering = false
  private lifting?: Shot
  private cueMotion?: (t: number) => number
  private fromCue = false
  private station?: Pose['station']
  private pausedMs = 0
  private centering?: { start: number, side: number, vertical: number }
  private lookYaw = 0
  private lookPitch = 0
  private aimOffsetYaw = 0
  private aimOffsetPitch = 0
  private frameId = 0
  private pendingStep = false
  private replay?: Replay
  private started = 0
  private pausedAt = 0
  private struck = false
  private skippable = false
  private finish?: () => void
  private angleShot?: Shot
  private pitch = normalPitch
  private picture!: Picture

  constructor(readonly view: View, private readonly sound: Foley, private readonly changed: () => void,
    private readonly beforeDraw?: (now: number) => Pose['turn']) {
    view.resize()
    window.addEventListener('resize', () => {
      view.resize()
      this.invalidate()
    })
  }

  get moving() { return !!this.replay }
  get zoom() { return this.mode === 'top' ? this.topZoom : this.viewZoom }
  get stance() { return this.crouchInspect === 'low' ? 'low' : this.mode }
  get canWatch() { return this.view.threeD && this.moving && !this.pausedAt }
  get observingTable() { return this.mode === 'table' && !!this.station }
  get canSkip() { return this.moving && this.skippable && !this.pausedAt }
  get cueView() { return this.mode === 'cue' }
  /** Only a displayed cue can suggest a colour. Retain the declared line
   * through the stroke, including after the shaft has been withdrawn. */
  get sightedShot() { return this.replay?.stroke.shot ?? this.picture?.shot ?? null }

  private resetSight() {
    this.viewZoom = 1
    this.lookYaw = this.lookPitch = 0
  }

  camera(stance: CameraMode | 'low', reset = false) {
    const mode = stance === 'low' ? 'table' : stance
    this.lowering = mode === 'cue' && !this.cueView
    this.lifting = this.cueView && mode === 'table' && !this.moving
      ? this.picture?.shot ?? undefined : undefined
    if (mode !== this.mode || this.crouchInspect) this.stanceAt = performance.now()
    // The overhead view has its own lens and no head rotation. A round
    // trip must leave the player's view below it untouched.
    if (reset || (mode !== 'top' && this.mode !== 'top')) this.resetSight()
    this.mode = !this.view.threeD && mode !== 'home' ? 'top' : mode
    this.topZoom = 1
    this.returning = 0
    this.crouchInspect = stance === 'low' ? 'low' : false
    this.aimOffsetYaw = this.aimOffsetPitch = 0
    if (reset || this.cueView) {
      this.station = undefined
      this.azimuth = 0
      this.tilt = .47
    }
    this.invalidate()
  }

  // Keep a player-selected line of sight when the next turn is prepared.
  // The cue, prediction, AI and network still use the recorded shot.
  private keepStation(observer = false) {
    if (this.station || !this.picture || !this.view.threeD || this.mode === 'home') return
    if (!observer && !this.canWatch) return
    const { cue, direction } = this.picture.pose
    this.station = { cue, direction }
  }

  watch(mode: 'table' | 'top' | 'low' | 'reset') {
    if (!this.canWatch) return
    this.keepStation()
    const next = mode === 'top' ? 'top' : 'table'
    if (next !== this.mode || !!this.crouchInspect !== (mode === 'low')) this.stanceAt = performance.now()
    this.mode = next
    this.crouchInspect = mode === 'low' ? 'low' : false
    if (mode === 'top') this.topZoom = 1
    if (mode === 'reset') {
      this.resetSight()
      this.azimuth = 0
      this.tilt = .47
    }
    this.changed()
    this.invalidate()
  }

  crouch(down: boolean) {
    // X owns only a temporary crouch. A subsequent W takes ownership
    // of the low view, even if X has yet to be released.
    if (this.crouchInspect === 'low') return
    if (!down) return this.stand()
    if (this.crouchInspect) return
    if (this.canWatch) this.watch('table')
    if (this.mode !== 'table') return
    this.crouchInspect = 'held'
    this.stanceAt = performance.now()
    this.invalidate()
  }

  stand() {
    if (!this.crouchInspect) return
    this.crouchInspect = false
    this.stanceAt = performance.now()
    this.invalidate()
  }

  look(dx: number, dy: number) {
    if (!this.view.threeD || this.mode === 'top' || this.pausedAt) return
    this.keepStation()
    this.lookYaw = clamp(this.lookYaw + dx * .001225, -1.35, 1.35)
    this.lookPitch = clamp(this.lookPitch + dy * .00072, -.68, .47)
    this.invalidate()
  }

  // Inspecting an instant replay from cue view can anchor the eye to the
  // old shot. Keep a deliberate walk, but let a look or zoom return to the
  // line prepared for the next shot. Leave any active drag intact.
  resumeAim(cue: Ball, direction: Point) {
    if (this.fromCue && this.station && !this.azimuth) this.station = { cue, direction }
  }

  /** Take the line chosen while walking. Looking around with the mouse is
   * independent of the player's stance and never moves a thin cut. */
  standingLine(fallback: Point) {
    const d = this.station?.direction ?? fallback
    return this.azimuth ? heading(Math.atan2(d.z, d.x) + this.azimuth) : d
  }

  align(delta = 0) {
    // Keep walking after the white settles without steering an unseen cue.
    // A table pick explicitly supplies a new direction.
    if (this.station && delta) {
      this.azimuth += delta
      this.invalidate()
      return 0
    }
    const angle = this.station ? 0 : this.azimuth
    if (this.mode === 'top') this.resetSight()
    this.station = undefined
    this.azimuth = 0
    this.invalidate()
    return angle + delta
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

  walk(radians: number) {
    if (!this.canWatch) return
    this.keepStation()
    if (this.mode === 'top') this.watch('table')
    this.azimuth += radians
    this.invalidate()
  }

  orbit(dx: number, dy: number) {
    if (!this.view.threeD || this.pausedAt) return
    this.keepStation()
    if (this.cueView && !this.moving) {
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
    this.keepStation()
    const close = this.cueView && !this.moving
    const zoom = clamp(this.zoom * factor, close ? .62 : .82, close ? 2.8 : 2.3)
    if (this.mode === 'top') this.topZoom = zoom
    else this.viewZoom = zoom
    this.invalidate()
  }

  show(balls: Ball[], direction: Shot, pullback: number, visible: boolean, guides: boolean,
    { placement, selected = null, showPower3D = false, editing = false, observing = false }: {
      placement?: Point, selected?: number | null, showPower3D?: boolean, editing?: boolean, observing?: boolean
    } = {}) {
    if (this.replay) return
    // The opponent can move the shaft without swinging the viewer around
    // the table. A player explicitly in cue view can follow the sight line.
    if (observing && !this.cueView) this.keepStation(true)
    const previous = this.picture?.shot
    if (!visible || !showPower3D || direction.side || direction.vertical) this.centering = undefined
    else if (previous && (previous.side || previous.vertical)) {
      this.centering = { start: performance.now(), side: previous.side, vertical: previous.vertical }
    }
    this.angleShot = direction
    // Hold the pre-shot eye position until the player starts to stand.
    this.pitch = sightPitch(balls, direction.direction)
    this.picture = {
      pose: { mode: this.mode, direction: direction.direction, cue: balls[0], azimuth: 0, tilt: 0, zoom: this.zoom,
        anchor: placement ? balls[0] : undefined, editing },
      balls, rotations: rotationsFor(balls), shot: visible ? direction : null, pullback, guides, placement, selected, showPower3D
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
    if (!this.fromCue) this.lookYaw = this.lookPitch = 0
    this.show(stroke.before.balls, stroke.shot, readyGap(stroke.shot.power), true, false, { observing: !this.fromCue })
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
      if (this.returning) this.returning += delay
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
    if (this.cueView && this.moving) this.rise(performance.now())
    this.stop(naturalEnd)
    done?.()
  }

  invalidate() {
    if (!this.frameId) this.frameId = requestAnimationFrame(this.draw)
  }

  private rise(at: number) {
    // Standing up must never cancel an orbit, mouse drag or zoom.
    this.mode = 'table'
    this.stanceAt = at
    this.aimOffsetYaw = this.aimOffsetPitch = this.returning = 0
    this.changed()
    this.invalidate()
  }

  private pan(ball: Ball) {
    return clamp((this.view.project(ball).x / innerWidth - .5) * 1.6, -.9, .9)
  }

  private draw = (now: number) => {
    // Sample live input before consuming the picture. Any invalidate()
    // during that update is already covered by this frame.
    const turn = this.beforeDraw?.(now) ?? (this.pendingStep && this.observingTable ? 'final' : undefined)
    this.pendingStep = false
    this.frameId = 0
    if (turn && turn !== 'final') this.invalidate()
    if (!this.picture) return
    if (this.pausedAt) now = this.pausedAt
    const scene = this.picture
    const pose = scene.pose
    pose.turn = turn
    scene.cueDots = this.cueDots
    if (this.replay) {
      const replay = this.replay
      const { shot, before, sim } = replay.stroke
      const ms = now - this.started - contactMs
      const t = ms / 1000
      const sinceRise = ms - riseMs
      scene.rolling = ms >= 0 && !this.pausedAt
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
        if (sinceRise >= 0 && this.cueView) this.rise(this.started + contactMs + riseMs)
        if (this.view.threeD) {
          // The observer sees the same delivery and withdrawal without
          // being made to stand up along with the player.
          scene.carry = this.fromCue ? smooth(sinceRise / 350) : smooth((ms - 150) / 490)
          if (scene.carry === 1) scene.shot = null
        } else if (ms >= 150) scene.shot = null
        if (t >= sim.duration) {
          // The next turn replaces this picture before it reaches the
          // camera. Carry a spectator's already integrated step across.
          this.pendingStep = !!turn && this.observingTable
          return this.skip(true)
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
        if (!this.pausedAt) this.invalidate()
      }
    }
    pose.mode = this.mode
    pose.station = this.station
    pose.stanceMs = Math.max(0, now - this.stanceAt)
    pose.zoom = this.zoom
    pose.azimuth = this.azimuth
    pose.peek = this.aimOffsetYaw
    pose.lookYaw = this.mode === 'top' ? 0 : this.lookYaw
    pose.lookPitch = this.mode === 'top' ? 0 : this.lookPitch
    pose.crouchInspect = !!this.crouchInspect
    const lift = this.angleShot?.elevation ?? 0
    pose.elevation = lift
    pose.tilt = this.cueView ? Math.max(this.pitch + this.aimOffsetPitch, lift + .085)
      : this.crouchInspect ? .18 : this.tilt
    let display = scene
    if (!this.replay && this.lowering && scene.shot) {
      const remaining = 1 - smooth(pose.stanceMs / lowerMs)
      if (remaining > 0) {
        this.invalidate()
        display = { ...scene, carry: remaining, guides: scene.guides && remaining < .06,
          showPower3D: scene.showPower3D && remaining < .06, pullback: scene.pullback + .095 * remaining }
      } else this.lowering = false
    } else if (!this.replay && this.lifting && !pose.editing && !scene.placement) {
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
    display.refresh = this.pausedAt ? 'paused' : this.frameId ? 'next' : undefined
    if (this.view.draw(display, now - this.pausedMs) && !this.pausedAt) this.invalidate()
  }
}
