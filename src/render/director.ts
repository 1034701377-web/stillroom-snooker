import { Replay, type Stroke } from '../game/replay.ts'
import type { Ball, Shot } from '../game/types.ts'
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

/** One draw per visible change. The idle table and menus never poll the renderer. */
export class Director {
  mode: CameraMode = 'home'
  zoom = 1
  cueDots = false
  private azimuth = 0
  private tilt = .47
  private low = false
  private aimOffsetYaw = 0
  private aimOffsetPitch = 0
  private frameId = 0
  private replay?: Replay
  private started = 0
  private pausedAt = 0
  private struck = false
  private finish?: () => void
  private angleShot?: Shot
  private picture!: Picture

  constructor(readonly view: View, private readonly sound: Foley) {
    view.resize()
    window.addEventListener('resize', () => {
      view.resize()
      this.invalidate()
    })
  }

  get moving() { return !!this.replay }
  get cueView() { return this.mode === 'cue' }

  camera(mode: CameraMode, reset = false) {
    this.mode = !this.view.threeD && mode !== 'home' ? 'top' : mode
    this.zoom = 1
    this.aimOffsetYaw = this.aimOffsetPitch = 0
    if (reset) {
      this.azimuth = 0
      this.tilt = .47
      this.low = false
    }
    this.invalidate()
  }

  crouch() {
    this.camera('cue')
    this.low = !this.low
  }

  orbit(dx: number, dy: number) {
    if (!this.view.threeD) return
    if (this.cueView && !this.moving) {
      this.aimOffsetYaw = clamp(this.aimOffsetYaw + dx * .001, -.18, .18)
      this.aimOffsetPitch = clamp(this.aimOffsetPitch + dy * .001, -.06, .19)
    } else {
      if (this.mode === 'top') this.mode = 'table'
      this.azimuth -= dx * .006
      this.tilt = clamp(this.tilt + dy * .004, .14, 1.37)
    }
    this.invalidate()
  }

  magnify(factor: number) {
    this.zoom = clamp(this.zoom * factor, this.cueView ? .62 : .82, this.cueView ? 2.8 : 2.3)
    this.invalidate()
  }

  show(balls: Ball[], direction: Shot, pullback: number, visible: boolean, guides: boolean, movingCue = false,
    selected: number | null = null, anchor?: Ball) {
    if (this.replay) return
    this.angleShot = direction
    this.picture = {
      pose: { mode: this.mode, direction: direction.direction, cue: balls[0], azimuth: 0, tilt: 0, zoom: this.zoom, anchor },
      balls, rotations: rotationsFor(balls), shot: visible ? direction : null, pullback, guides, movingCue, selected
    }
    this.invalidate()
  }

  start(stroke: Stroke, done: () => void, drawn = false) {
    this.stop()
    this.show(stroke.before.balls, stroke.shot, .018, true, false)
    this.replay = new Replay(stroke)
    this.finish = done
    this.struck = false
    this.started = performance.now() - (drawn ? 218 : 0)
    this.invalidate()
  }

  pause(paused: boolean) {
    if (!this.replay) return
    if (paused && !this.pausedAt) this.pausedAt = performance.now()
    if (!paused && this.pausedAt) {
      this.started += performance.now() - this.pausedAt
      this.pausedAt = 0
      this.invalidate()
    }
  }

  stop() {
    this.replay = this.finish = undefined
    this.pausedAt = 0
    this.sound.stop()
  }

  skip() {
    const done = this.finish
    this.stop()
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
    scene.showPower3D = this.cueView && !this.moving
    pose.mode = this.mode
    pose.zoom = this.zoom
    pose.azimuth = this.azimuth
    pose.peek = this.aimOffsetYaw
    const lift = this.angleShot?.elevation ?? 0
    pose.tilt = this.cueView && !pose.follow
      ? Math.max((this.low ? .124 : .213) + this.aimOffsetPitch, lift + .085) : this.tilt
    if (this.replay) {
      const replay = this.replay
      const { shot, before, sim } = replay.stroke
      const t = ((this.pausedAt || now) - this.started) / 1000 - .32
      if (t < 0) {
        const p = clamp(1 + t / .32, 0, 1)
        const retreat = .044 + .245 * shot.power
        scene.pullback = p < .68 ? .018 + (retreat - .018) * Math.sin(p * 2.31)
          : retreat * (1 - ((p - .68) / .32) ** 2)
      } else {
        if (!this.struck && t < .24) this.sound.strike(shot, this.pan(before.balls[0]))
        this.struck = true
        replay.at(t, index => {
          const event = sim.events[index]
          this.sound.impact(event, this.pan(replay.balls[event.i]))
        })
        scene.balls = replay.balls
        scene.rotations = replay.rotations
        if (t > (this.cueView ? .38 : .22)) pose.follow = replay.balls[0]
        scene.shot = t < .22 ? shot : null
        if (scene.shot) {
          // Keep the tip in its original stroke space during the follow-through.
          scene.pullback = -.052 * Math.sin(Math.min(1, t / .096) * Math.PI / 2) + .17 * (t / .22) ** 3
        }
        if (t >= sim.duration + .23) return this.skip()
      }
      if (!this.pausedAt) this.invalidate()
    }
    if (this.view.draw(scene, now)) this.invalidate()
  }
}
