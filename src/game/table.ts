import type { Ball, Point } from './types.ts'

export const RADIUS = .02625
/** Maximum offset of the cue tip from the striking axis, in ball radii. */
export const TIP_OFFSET = .60
// Stillroom's cloth between cushion noses, in metres. Square returns at
// either end put the ball centre at |x|=1.77075 or |z|=.87035. The same
// dimensions drive bed, jaws, spots, cue clearance and the shot solver.
export const HALF_LENGTH = 3.594 / 2
export const HALF_WIDTH = 1.7932 / 2
export const BAULK = -HALF_LENGTH + .737
export const D_RADIUS = .292
export const SPOTS: Record<number, Point> = {
  2: { x: BAULK, z: D_RADIUS },
  3: { x: BAULK, z: -D_RADIUS },
  4: { x: BAULK, z: 0 },
  5: { x: 0, z: 0 },
  6: { x: HALF_LENGTH / 2, z: 0 },
  7: { x: HALF_LENGTH - .324, z: 0 }
}
// A pocket has a round well and a straight, cloth-wrapped front edge.
// Its unit normal points into the well. On a slow approach the white can
// rest up to the same line across the width of the mouth.
export const POCKETS = [-1, 1].flatMap(s => [-1, 0, 1].map(t => {
  const middle = t === 0
  const offset = middle ? .047 : .021
  return {
    x: t * (HALF_LENGTH + offset), z: s * (HALF_WIDTH + offset),
    r: middle ? .063 : .060, nx: t * Math.SQRT1_2, nz: middle ? s : s * Math.SQRT1_2,
    shelf: middle ? offset - .0005 : offset * Math.SQRT2 + .02255
  }
}))
export type Pocket = (typeof POCKETS)[number]

/** Positive inside the opening. The front chord truncates the circular well. */
export function pocketDepth(p: Pocket, x: number, z: number) {
  const u = x - p.x, v = z - p.z
  return Math.min(p.r - Math.sqrt(u * u + v * v), p.shelf + u * p.nx + v * p.nz)
}

/** Trace this arc, then close with a straight segment across the shelf. */
export function pocketArc(p: Pocket) {
  const angle = Math.atan2(p.nz, p.nx)
  const span = Math.acos(-p.shelf / p.r)
  return { start: angle - span, end: angle + span }
}

export const BOUNDS = { minX: -HALF_LENGTH, maxX: HALF_LENGTH, minZ: -HALF_WIDTH, maxZ: HALF_WIDTH }

export function rack(): Ball[] {
  const balls: Ball[] = []
  function place(n: number, { x, z }: Point) {
    balls.push({ i: balls.length, n, x, y: RADIUS, z, r: RADIUS, active: true })
  }
  place(0, { x: BAULK, z: D_RADIUS / 2 })
  const spacing = RADIUS * 2 + .000025
  for (let row = 0; row < 5; row++) {
    for (let j = 0; j <= row; j++) {
      place(1, { x: SPOTS[6].x + 2 * RADIUS + .0025 + row * spacing * Math.sqrt(3) / 2, z: (j - row / 2) * spacing })
    }
  }
  for (let n = 2; n <= 7; n++) place(n, SPOTS[n])
  return balls
}
