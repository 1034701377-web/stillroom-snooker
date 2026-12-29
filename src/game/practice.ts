import { HALF_LENGTH, HALF_WIDTH, POCKETS, RADIUS, rack } from './table.ts'
import type { Ball, Point, Simulation } from './types.ts'

export type Layout = 'line-up' | 'rack' | 'straight' | 'empty'

export function layout(kind: Layout): Ball[] {
  const balls = rack()
  if (kind === 'rack') return balls
  if (kind === 'line-up') {
    const xs = [-.91, -.76, -.61, -.46, -.31, -.16, .15, .3, .45, .6, .75, 1.0, 1.11, 1.22, 1.33]
    xs.forEach((x, index) => Object.assign(balls[index + 1], { x, z: 0 }))
    Object.assign(balls[0], { x: .15, z: .36 })
  } else {
    for (const b of balls) b.active = b.i === 0
    if (kind === 'straight') {
      Object.assign(balls[0], { x: 0, z: .31 })
      Object.assign(balls[1], { x: 0, z: -.21, active: true })
    }
  }
  return balls
}

/** Dragging and tapping share the same limits, including at the pocket lips. */
export function legalPoint(balls: Ball[], i: number, p: Point): boolean {
  return Math.abs(p.x) <= HALF_LENGTH - RADIUS && Math.abs(p.z) <= HALF_WIDTH - RADIUS
    && !POCKETS.some(q => Math.hypot(p.x - q.x, p.z - q.z) < q.r + .006)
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
  constructor(public balls: Ball[]) {}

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
