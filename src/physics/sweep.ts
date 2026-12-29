import { HALF_LENGTH as A, HALF_WIDTH as B } from '../game/table.ts'
import { timeOfContact, traceRail } from './geometry.ts'
import type { Body } from './contact.ts'
import { potHeight } from './bed.ts'

const nose = .036

/** Free flight is linear between force samples. Solve for the first time
 * the centres are exactly one diameter apart, even for a thin grazing hit.
 */
export function nextHit(all: Body[], moving: Body[], limit: number, clearance: number) {
  let t = limit, first: Body | undefined, second: Body | undefined
  const normal = { x: 0, z: 0, pocket: undefined as number | undefined }
  // On a long unimpeded roll, reuse a conservative lower bound on the
  // nearest pair's horizontal separation. In one step no pair can close
  // either axis faster than twice the largest velocity component.
  let fastest = 0
  for (const a of moving) fastest = Math.max(fastest, Math.abs(a.vx), Math.abs(a.vz))
  const closing = 2 * fastest * limit
  const scan = clearance <= closing
  if (scan) clearance = Infinity
  for (let i = 0; i < moving.length; i++) {
    const a = moving[i]
    if (!a.active) continue
    if (scan) for (let j = 0; j < all.length; j++) {
      const b = all[j]
      if (!b.active || (b.awake && b.i <= a.i)) continue
      const x = b.x - a.x
      const r = a.r + b.r
      const vx = b.vx - a.vx
      if (Math.abs(x) > r + Math.abs(vx) * t) {
        clearance = Math.min(clearance, Math.abs(x) - r)
        continue
      }
      const z = b.z - a.z, vz = b.vz - a.vz
      if (Math.abs(z) > r + Math.abs(vz) * t) {
        clearance = Math.min(clearance, Math.abs(z) - r)
        continue
      }
      clearance = 0
      const y = b.y - a.y, vy = b.vy - a.vy
      const dt = timeOfContact(x * x + y * y + z * z - r * r,
        x * vx + y * vy + z * vz, vx * vx + vy * vy + vz * vz, t)
      if (dt < t) {
        first = a
        second = b
        t = dt
      }
    }
    const ax = Math.abs(a.x), az = Math.abs(a.z)
    const reach = a.r + t * (Math.abs(a.vx) + Math.abs(a.vz))
    if (ax + reach < A && az + reach < B) continue
    // Above the nose a jump has progressively less overlap with the rail.
    const height = Math.max(0, a.y + a.vy * t * .5 - nose)
    if (height >= a.r) continue
    const r = height === 0 ? a.r : Math.sqrt(a.r * a.r - height * height)
    // The bed records the drop at the end of this substep. A falling
    // ball clears the jaw at the capture height, even mid-substep.
    const until = a.pocket >= 0 && a.vy < 0 ? Math.min(t, (potHeight - a.y) / a.vy) : t
    if (until <= 0) continue
    const dt = traceRail(a.x, a.z, a.vx, a.vz, r, until, normal)
    if (dt < until) {
      first = a
      second = undefined
      t = dt
    }
  }
  return { t, first, second, nx: normal.x, nz: normal.z, pocket: normal.pocket, gap: first ? 0 : clearance - closing }
}
