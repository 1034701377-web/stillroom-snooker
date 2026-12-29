import type { Ball, Point, Shot } from '../game/types.ts'
import { RADIUS } from '../game/table.ts'

export type CameraMode = 'home' | 'table' | 'cue'
export interface Pose {
  mode: CameraMode
  /** A stationary reference used while the balls are moving. */
  cue: Ball
  direction: Point
  /** A chosen viewing position can outlive the stroke, independent of aim. */
  station?: { cue: Ball, direction: Point }
  azimuth: number
  tilt: number
  zoom: number
  /** Keyboard travel includes its own easing. The final step has no successor. */
  turn?: 'fine' | 'sweep' | 'final'
  /** Requested bridge rise. Automatic obstruction clearance only moves the shaft. */
  lift?: number
  peek?: number
  /** Desktop head rotation. Independent of the stance and actual shot. */
  lookYaw?: number
  lookPitch?: number
  anchor?: Point
  editing?: boolean
  /** Low standing inspection crouch without showing the cue stick. */
  crouchInspect?: boolean
  /** Time since a change of stance, on the same clock as the stroke. */
  stanceMs?: number
  /** A reversal covers only the unfinished part of a full motion. */
  stanceDuration?: number
}
// Only the in-hand cursor uses these colours. Contact guides stay white.
export const placementInk = { legal: '#2bc94e', blocked: '#d94821' } as const

/** An empty marker means the mouse is outside the cloth. The white
 * stays at its last accepted position until a legal click. */
export interface Placement {
  point: Point | null
  legal: boolean
  /** The local pointer stays on screen as the eye moves. A remote
   * player's ring already has fixed table coordinates. */
  reproject?(): void
}
export interface Picture {
  /** Keep motion detail across drag samples without polling a stationary
   * mouse. Otherwise the director and the eye decide the final frame. */
  refresh?: 'next' | 'drag' | 'paused'
  pose: Pose
  balls: readonly Ball[]
  shot: Shot | null
  /** World-space xyzw quaternions in stable rack order, including potted balls. */
  rotations?: Float32Array
  cueDots?: boolean
  showPower3D?: boolean
  /** Editing cursor, separate from the cue-in-hand marker. */
  hoverPoint?: Point | null
  hoverLegal?: boolean
  pullback: number
  /** Lift and take the shaft off the line as the player gets up. */
  carry?: number
  /** A manual change of stance takes the cue along with the body. */
  carryWithPlayer?: boolean
  rolling?: boolean
  guides: boolean
  placement?: Placement
  selected: number | null
}
export interface View {
  threeD: boolean
  adaptive?: boolean
  draw(picture: Picture, now: number): boolean | void
  resize(): void
  project(p: Point, height?: number): { x: number; y: number }
  point(x: number, y: number, height?: number): Point | null
}

/** One measured step on the cloth in a screen direction, even after
 * orbiting the table. Project on the plane of the ball centres. */
export function tableStep(view: View, from: Point, dx: number, dy: number, distance: number) {
  const pixel = view.project(from, RADIUS)
  const end = view.point(pixel.x + dx, pixel.y + dy, RADIUS)
  if (!end) return null
  const x = end.x - from.x, z = end.z - from.z
  const length = Math.hypot(x, z)
  if (!(length > 0)) return null
  return { x: from.x + distance * x / length, z: from.z + distance * z / length }
}

export function pick(view: View, balls: readonly Ball[], x: number, y: number, slop: number) {
  let best = Infinity
  let result: Ball | null = null
  for (const b of balls) {
    if (!b.active) continue
    const p = view.project(b)
    const a = view.project({ x: b.x + RADIUS, z: b.z })
    const c = view.project({ x: b.x, z: b.z + RADIUS })
    const radius = Math.max(Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(p.x - c.x, p.y - c.y))
    const dist = Math.hypot(p.x - x, p.y - y)
    if (dist < best && dist <= radius + slop) {
      best = dist
      result = b
    }
  }
  return result
}
