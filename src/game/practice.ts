import { canRest } from '../physics/geometry.ts'
import { normalLift, towards } from './aim.ts'
import { HALF_WIDTH, RADIUS, rack } from './table.ts'
import type { Ball, Point, Shot, Simulation } from './types.ts'

export const layouts = ['line-up', 'straight', 'half-ball', 'weight', 'double', 'pace', 'rack', 'empty'] as const
export type Layout = typeof layouts[number]

export interface PracticeSetup {
  balls: Ball[]
  opening?: Shot
  /** Player input above the natural bridge, independent of shaft clearance. */
  lift?: number
}

export function layout(kind: Layout): Ball[] {
  const balls = rack()
  if (kind === 'rack') return balls
  if (kind === 'line-up') {
    const xs = [-.91, -.76, -.61, -.46, -.31, -.16, .15, .3, .45, .6, .75, 1.0, 1.11, 1.22, 1.33]
    xs.forEach((x, index) => Object.assign(balls[index + 1], { x, z: 0 }))
    Object.assign(balls[0], { x: .15, z: .36 })
  } else {
    for (const b of balls) b.active = b.i === 0
    const pair = (x: number, z: number, redX: number, redZ: number) => {
      Object.assign(balls[0], { x, z })
      Object.assign(balls[1], { x: redX, z: redZ, active: true })
    }
    if (kind === 'straight') pair(0, .31, 0, -.21)
    if (kind === 'half-ball') pair(.32, -.37 + RADIUS, .84, -.37)
    if (kind === 'weight') pair(.049, .67 + 2 * RADIUS - HALF_WIDTH, .049, .43 - HALF_WIDTH)
    if (kind === 'double') pair(-1.07, -.4, -.95, 0)
    if (kind === 'pace') Object.assign(balls[0], { x: -1.04, z: -.145 })
  }
  return balls
}

/** Dragging and tapping share the same limits, including at the pocket lips. */
export function legalPoint(balls: Ball[], i: number, p: Point): boolean {
  return canRest(p, RADIUS)
    && !balls.some(b => b.i !== i && b.active && Math.hypot(b.x - p.x, b.z - p.z) < RADIUS + b.r - 1e-8)
}

export function arrange(balls: Ball[], i: number, p: Point | null): Ball[] {
  if (!balls[i] || (p ? !legalPoint(balls, i, p) : i === 0)) return balls
  const next = balls.slice()
  next[i] = p ? { ...balls[i], x: p.x, z: p.z, y: RADIUS, active: true } : { ...balls[i], active: false }
  return next
}

/** A working copy of a free-table layout. Only confirmation replaces the
 * playable frame. Picking from the rack dispenses reds until it runs out,
 * whereas picking a red on the cloth always moves that particular ball. */
export class LayoutEditor {
  selected: number | null = null
  private dispensing = false
  constructor(public balls: Ball[], public opening?: Shot) {}

  /** A starting sight line only. Actual travel, contacts and pots always
   * come from the regular shot solver. Moving a ball clears the setup. */
  static preset(kind: Layout) {
    const editor = new LayoutEditor(layout(kind))
    if (kind === 'straight' || kind === 'double' || kind === 'line-up' || kind === 'half-ball' || kind === 'weight') {
      const direction = kind === 'half-ball' ? { x: 1, z: 0 }
        : kind === 'double' ? towards(editor.balls[0], editor.balls[1]) : { x: 0, z: -1 }
      editor.opening = { direction, power: kind === 'weight' ? .32 : .5, vertical: 0, side: 0, elevation: normalLift }
    }
    if (kind === 'pace') {
      // Slightly off square so the returning cue ball misses its own
      // line. A single detent either side of 50% changes the return.
      const angle = -.067732486
      editor.opening = { direction: { x: Math.cos(angle), z: Math.sin(angle) },
        power: .5, vertical: 0, side: 0, elevation: normalLift }
    }
    return editor
  }

  select(i: number | null) {
    this.selected = i
    this.dispensing = false
  }

  choose(value: number) {
    const available = this.balls.find(b => b.n === value && !b.active)
    this.select(available?.i ?? (value === 1 ? null : this.balls.find(b => b.n === value)?.i ?? null))
    this.dispensing = !!available && value === 1
  }

  get next() {
    return this.dispensing ? this.balls.find(b => b.n === 1 && !b.active)?.i ?? null : this.selected
  }

  position(i: number, p: Point | null) {
    const next = arrange(this.balls, i, p)
    if (next === this.balls) return false
    this.opening = undefined
    this.balls = next
    if (p) this.selected = i
    else this.select(null)
    return true
  }
}

export function freeResult(sim: Simulation): Ball[] {
  if (sim.balls[0].active) return sim.balls
  const cue = rack()[0]
  if (legalPoint(sim.balls, 0, cue)) return arrange(sim.balls, 0, cue)
  for (let z = -.6; z <= .6; z += .09) {
    for (let x = -1.36; x <= 1.36; x += .09) {
      if (legalPoint(sim.balls, 0, { x, z })) return arrange(sim.balls, 0, { x, z })
    }
  }
  throw new Error('The table has no clear space for the cue ball.')
}
