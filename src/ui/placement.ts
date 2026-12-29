import type { Frame } from '../game/frame.ts'
import { BAULK, D_RADIUS, RADIUS } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import { pick, type View } from '../render/view.ts'
import { canPlaceCue } from '../rules/index.ts'

/** Hover can slide along the D or a neighbouring ball. A click must hit
 * a legal spot or the current white, so a miss never commits a distant spot. */
export function placementTarget(view: View, frame: Frame, placing: Frame,
  { x, y }: { x: number; y: number }, confirm: boolean): Point | null {
  // Track the centre of the white, with a cloth hit as a second choice
  // near the painted boundary. Keep the camera anchored to the starting spot.
  const white = placing.balls[0]
  const centre = view.point(x, y)
  const cloth = view.point(x, y, 0)
  let target = centre && canPlaceCue(frame, centre) ? centre : cloth && canPlaceCue(frame, cloth) ? cloth : null
  if (confirm && pick(view, placing.balls, x, y, 0)?.i === 0 && !target) target = white
  if (confirm || target) return target
  if (centre) {
    const dx = Math.min(0, centre.x - BAULK)
    const radius = Math.hypot(dx, centre.z)
    if (centre.x > BAULK + RADIUS || radius > D_RADIUS + RADIUS) return null
    const scale = D_RADIUS / Math.max(D_RADIUS, radius)
    target = { x: BAULK + dx * scale, z: centre.z * scale }
    // Slide up to an obstruction, always keeping the preview legal.
    if (!canPlaceCue(frame, target)) {
      let low = 0, high = 1
      for (let i = 0; i < 10; i++) {
        const k = (low + high) / 2
        if (canPlaceCue(frame, { x: white.x + (target.x - white.x) * k, z: white.z + (target.z - white.z) * k })) low = k
        else high = k
      }
      target = { x: white.x + (target.x - white.x) * low, z: white.z + (target.z - white.z) * low }
    }
  }
  return target
}
