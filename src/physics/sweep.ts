import { HALF_LENGTH as A, HALF_WIDTH as B } from '../game/table.ts'
import { timeOfContact, traceRail } from './geometry.ts'
import type { Body } from './contact.ts'

const nose = .036

/** Free flight is linear between force samples. Solve for the first time
 * the centres are exactly one diameter apart, even for a thin grazing hit.
 */
export function nextHit(all: Body[], moving: Body[], limit: number) {
  let t = limit, first: Body | undefined, second: Body | undefined
  const normal = { x: 0, z: 0 }
  for (let i = 0; i < moving.length; i++) {
    const a = moving[i]
    if (!a.active) continue
    for (let j = 0; j < all.length; j++) {
      const b = all[j]
      if (!b.active || (b.awake && b.i <= a.i)) continue
      const x = b.x - a.x
      const r = a.r + b.r
      const vx = b.vx - a.vx
      if (Math.abs(x) > r + Math.abs(vx) * t) continue
      const z = b.z - a.z, vz = b.vz - a.vz
      if (Math.abs(z) > r + Math.abs(vz) * t) continue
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
    const dt = traceRail(a.x, a.z, a.vx, a.vz, r, t, normal)
    if (dt < t) {
      first = a
      second = undefined
      t = dt
    }
  }
  return { t, first, second, nx: normal.x, nz: normal.z }
}
