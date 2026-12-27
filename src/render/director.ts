import { Replay, type Stroke } from '../game/replay.ts'
import type { Ball, Shot } from '../game/types.ts'
import type { Foley } from '../audio/foley.ts'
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
  private tableAngle = 0
  private tableTilt = 1.19
  private eye = .235
  private angleGoal = 0
  private tiltGoal = 1.19
  private lastOrbitFrame = 0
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
    if (reset) {
      this.tableAngle = 0
      this.tableTilt = 1.19
      this.eye = .235
    }
    this.angleGoal = this.tableAngle
    this.tiltGoal = this.tableTilt
    this.lastOrbitFrame = 0
    this.invalidate()
  }

  crouch() {
    this.camera('cue')
    this.eye = this.eye < .16 ? .235 : .107
  }

  orbit(dx: number, dy: number) {
    if (!this.view.threeD) return
    if (this.cueView) this.eye = clamp(this.eye + dy * .004, .075, 1.1)
    else {
      if (this.mode === 'top') this.mode = 'table'
      this.angleGoal -= dx * .006
      this.tiltGoal = clamp(this.tiltGoal + dy * .005, .075, Math.PI / 2 - .001)
    }
    this.invalidate()
  }

  magnify(factor: number) {
    this.zoom = clamp(this.zoom * factor, this.cueView ? .62 : .82, this.cueView ? 2.8 : 2.3)
    this.invalidate()
  }

  show(balls: Ball[], direction: Shot, pullback: number, visible: boolean, guides: boolean, movingCue = false,
    selected: number | null = null) {
    if (this.replay) return
    this.angleShot = direction
    this.picture = {
      pose: { mode: this.mode, direction: direction.direction, cue: balls[0], azimuth: 0, tilt: 0, zoom: this.zoom },
      balls, shot: visible ? direction : null, pullback, guides, movingCue, selected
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
    // Smooth irregular mouse / touch batches in time, never the aiming direction.
    if (this.tableAngle !== this.angleGoal || this.tableTilt !== this.tiltGoal) {
      const dt = this.lastOrbitFrame ? now - this.lastOrbitFrame : 16
      const mix = 1 - Math.exp(-dt / 18)
      this.tableAngle += mix * (this.angleGoal - this.tableAngle)
      this.tableTilt += mix * (this.tiltGoal - this.tableTilt)
      if (Math.abs(this.angleGoal - this.tableAngle) + Math.abs(this.tiltGoal - this.tableTilt) < .0003) {
        this.tableAngle = this.angleGoal
        this.tableTilt = this.tiltGoal
        this.lastOrbitFrame = 0
      } else {
        this.lastOrbitFrame = now
        this.invalidate()
      }
    }
    pose.mode = this.mode
    pose.zoom = this.zoom
    pose.azimuth = this.tableAngle
    pose.tilt = this.cueView ? Math.max(this.eye, (this.angleShot?.elevation ?? 0) + .076) : this.tableTilt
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
        scene.shot = t < .22 ? shot : null
        if (scene.shot) {
          // Keep the tip in its original stroke space during the follow-through.
          scene.pullback = -.052 * Math.sin(Math.min(1, t / .096) * Math.PI / 2) + .17 * (t / .22) ** 3
        }
        if (t >= sim.duration + .23) return this.skip()
      }
      if (!this.pausedAt) this.invalidate()
    }
    this.view.draw(scene)
  }
}
