import type { Frame } from '../game/frame.ts'
import { BAULK, HALF_LENGTH, HALF_WIDTH } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import type { Placement, View } from '../render/view.ts'
import { canPlaceCue } from '../rules/index.ts'

export const noMarker: Placement = { point: null, legal: false }
type Cursor = { x: number, y: number } | null

/** A turn can start or finish between pointer events. Resolve a click
 * against the displayed eye and each draw against its new eye. */
export class PlacementCursor implements Placement {
  point: Point | null = null
  legal = false
  #cursor: Cursor = null
  #target: (cursor: Cursor) => Placement

  constructor(target: (cursor: Cursor) => Placement) {
    this.#target = target
  }

  reproject(cursor = this.#cursor) {
    this.#cursor = cursor
    const { point, legal } = this.#target(cursor)
    if (this.point?.x === point?.x && this.point?.z === point?.z && this.legal === legal) return false
    this.point = point
    this.legal = legal
    return true
  }
}

/** Keep the marker exactly under the cursor, including invalid spots.
 * A ball centre projects above the cloth, so intersect the bed at y = 0. */
export function placementTarget(view: Pick<View, 'point'>, frame: Frame,
  cursor: Cursor): Placement {
  if (!cursor) return noMarker
  const hit = view.point(cursor.x, cursor.y, 0)
  if (!hit || Math.abs(hit.x) > HALF_LENGTH || Math.abs(hit.z) > HALF_WIDTH) return noMarker
  // Pointer coordinates are floats. Round-trip points on the baulk line
  // can miss it by a fraction of a micrometre.
  const point = Math.abs(hit.x - BAULK) < 1e-6 ? { x: BAULK, z: hit.z } : hit
  return { point, legal: canPlaceCue(frame, point) }
}
