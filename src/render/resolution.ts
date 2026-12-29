export const cachePixels = 1_400_000
type Load = 'still' | 'moving' | 'cached'
// Below 640 × 360 the far balls lose their rims, with little additional
// throughput in the software-rendered turn test.
const sweepFloor = 640 * 360

// A missed refresh can come between two punctual ones. Ignore the worst
// interval and bound the cost of any others before averaging the sweep.
function sustainedCost(times: readonly number[]) {
  if (times.length < 10) return 0
  let total = 0, worst = 0, slow = 0
  for (const dt of times) {
    if (dt > 37) slow++
    const cost = Math.min(dt, 64)
    total += cost
    worst = Math.max(worst, cost)
  }
  return slow >= 4 ? (total - worst) / (times.length - 1) : 0
}

/** Estimate a pixel budget from consecutive camera frames only.
 * A cue rests for seconds between adjustments. That gap says nothing
 * about how long the previous frame took to draw. */
export class FrameBudget {
  private last?: number
  private pixels: number
  private rendered = 0
  private lag = 0
  private recovery = 0
  private recent: number[] = []
  private cooldown = 0

  // The first few full-size SwiftShader frames can consume almost the
  // entire lean. Start at the motion floor and retain normal recovery.
  constructor(swiftShader = false) {
    this.pixels = swiftShader ? sweepFloor : Infinity
  }

  get limited() { return this.pixels < Infinity }

  /** full is the pixel count after the display and memory caps. Return a
   * linear scale. The final frame, a short nudge and a paused replay keep
   * full quality. Projection, input and HUD always stay in CSS pixels. */
  scale(now: number, full: number, load: Load) {
    const dt = this.last === undefined ? 0 : now - this.last
    if (load !== 'moving' || dt >= 900) {
      // Independent nudges and isolated stalls cannot form one slow sweep.
      this.lag = this.recent.length = 0
    } else if (dt > 0) {
      if (this.cooldown > 0) this.cooldown--
      else {
        this.recent.push(dt)
        if (this.recent.length > 10) this.recent.shift()
        // Ignore isolated shader compilation and scheduling hiccups.
        this.lag = dt > 37 ? this.lag + (dt > 96 ? 3 : dt > 59 ? 2 : 1) : Math.max(0, this.lag - 2)
        let cost = sustainedCost(this.recent)
        if (this.lag >= 6) {
          const times = this.recent.slice(-5).sort((a, b) => a - b)
          cost = Math.max(cost, times[Math.floor((times.length - 1) / 2)])
        }
        if (cost > 38 || this.lag >= 6) {
          const cap = Math.max(sweepFloor, Math.round(this.rendered * 28 / cost))
          if (cap < .88 * this.rendered) this.pixels = cap
          this.cooldown = 4
          this.lag = this.recovery = this.recent.length = 0
        }
        // Wait for sustained headroom before increasing the budget.
        this.recovery = dt <= 19 ? this.recovery + 1 : Math.max(0, this.recovery - 5)
        if (this.limited && this.recovery >= 64 && this.rendered >= this.pixels * .99) {
          this.pixels = this.pixels * 1.38 >= full ? Infinity : this.pixels * 1.38
          this.recovery = this.recent.length = 0
          this.cooldown = 4
        }
      }
    }
    this.last = load === 'moving' ? now : undefined
    // A fixed camera only needs the spheres and a depth copy. A few
    // seconds of that cheap pass cannot predict the next camera sweep.
    const cap = load === 'cached' ? Math.min(cachePixels, 4 * this.pixels) : this.pixels
    this.rendered = load === 'still' || !this.limited ? full : Math.min(full, cap)
    return Math.sqrt(this.rendered / full)
  }
}
