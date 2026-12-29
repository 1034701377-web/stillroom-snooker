import type { Frame } from '../game/frame.ts'
import { BAULK, D_RADIUS, RADIUS } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import type { View } from '../render/view.ts'
import { canPlaceCue } from '../rules/index.ts'

/** The placement ring is drawn on the cloth, so intersect that same
 * plane even at a low viewing angle. Only a confirmed point moves the ball. */
export function placementTarget(view: Pick<View, 'point'>, frame: Frame, previous: Point,
  { x, y }: { x: number; y: number }, confirm: boolean): Point | null {
  const hit = view.point(x, y, 0)
  if (!hit) return null
  if (canPlaceCue(frame, hit)) return hit
  // A click on the ring itself still works at the baulk line.
  if (confirm) return Math.hypot(previous.x - hit.x, previous.z - hit.z) <= RADIUS ? previous : null
  const dx = Math.min(0, hit.x - BAULK)
  const radius = Math.hypot(dx, hit.z)
  if (hit.x > BAULK + RADIUS || radius > D_RADIUS + RADIUS) return null
  const scale = D_RADIUS / Math.max(D_RADIUS, radius)
  const target = { x: BAULK + dx * scale, z: hit.z * scale }
  if (canPlaceCue(frame, target)) return target
  // Slide the preview up to an obstruction without crossing it.
  const between = (k: number) => ({
    x: previous.x + (target.x - previous.x) * k,
    z: previous.z + (target.z - previous.z) * k
  })
  let low = 0, high = 1
  for (let i = 0; i < 10; i++) {
    const k = (low + high) / 2
    if (canPlaceCue(frame, between(k))) low = k
    else high = k
  }
  return between(low)
}
