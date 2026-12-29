/** World units are metres and seconds. The cloth is y=0. +x points to black, +z to yellow. */
export interface Point { x: number; z: number }
export interface Ball extends Point {
  /** Stable index into the rack. 0 cue, 1..15 reds, 16..21 yellow through black. */
  i: number
  /** Snooker value, 0 for the cue ball. */
  n: number
  y: number
  r: number
  active: boolean
  /** World-space orientation retained between recorded strokes. Defaults to identity. */
  qx?: number
  qy?: number
  qz?: number
  qw?: number
}
export interface Shot {
  direction: Point
  /** Fraction of maximum stroke. Right side and follow are positive, each -1..1. */
  power: number
  side: number
  vertical: number
  /** Radians above horizontal. */
  elevation: number
}
export interface Impact {
  t: number
  kind: 'ball' | 'cushion' | 'leather' | 'pot' | 'off' | 'cloth'
  /** Ball i, and for a ball contact its partner j. Relative speed in m/s. */
  i: number
  j?: number
  speed: number
  /** A cushion with an index is a rubber pocket jaw. Leather and pot
   * events identify the same pocket independently of the jaw. */
  pocket?: number
}
export interface Sample {
  t: number
  /** x, y, z for each ball in order, with y below -0.1 after leaving the table. */
  xyz: Float32Array
  /** Unit quaternions in rack order, xyzw. Absent on legacy recordings. */
  rot?: Float32Array
}
export interface Simulation {
  balls: Ball[]
  duration: number
  frames: Sample[]
  events: Impact[]
  firstHits: number[]
  potted: number[]
  outOfBounds: number[]
  jumpFoul: boolean
  jumpReview?: boolean
  pushedTouching: number[]
  cueStrikes: number
}
