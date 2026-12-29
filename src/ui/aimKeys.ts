// Angles in radians. A/D move the *player* left/right round the white.
// With +X down the table, stepping left rotates the shot towards +Z.
export function turnSide(key: string) {
  if (key === 'a' || key === 'arrowleft') return 1
  if (key === 'd' || key === 'arrowright') return -1
  return 0
}

export function controlKey(e: KeyboardEvent) {
  // Physical keys still work with an IME or a non-Latin layout selected.
  return /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()
}

const clamp = (x: number) => Math.max(0, Math.min(1, x))

/** Integrate velocity analytically. A short press rolls into movement
 * immediately after the first nudge. A longer one crosses into a sweep
 * without a discontinuous jump at a particular display frame. */
export function turnMotion(seconds: number, cue: boolean, fine: boolean) {
  const t = Math.max(0, seconds - .016)
  if (fine) {
    const u = Math.min(t, .24)
    return { angle: .003 * t + .004 * (u * u / .48 + t - u), speed: 0 }
  }
  const first = .144
  const u = Math.min(first, t)
  const low = .18 * (u * u / (2 * first) + t - u)
  const start = .118, duration = .134
  const v = clamp((t - start) / duration)
  const high = .312 * (duration * v ** 3 * (1 - v / 2) + Math.max(0, t - start - duration))
  const scale = cue ? 1 : 1.24
  return {
    angle: (low + high) * scale,
    speed: (.18 * u / first + .312 * v * v * (3 - 2 * v)) * scale
  }
}

export class AimKeys {
  private held = new Set<string>()
  private sign = 0
  private since = 0
  private last = 0
  private applied = 0
  private fine = false
  private cue = false
  private coast = 0
  private duration = 0

  get active() { return !!(this.sign || this.coast) }

  // A nudge should never blur the very edge the player is judging.
  // Keep its short release in the same category as the press.
  get motion(): 'fine' | 'sweep' | undefined {
    if (!this.active) return
    if (this.coast) return Math.abs(this.coast) < .0017 ? 'fine' : 'sweep'
    return this.fine || this.last - this.since < 55 ? 'fine' : 'sweep'
  }

  cancel() {
    this.sign = this.coast = this.applied = 0
    this.last = 0
    this.held.clear()
  }

  advance(now: number) {
    // The frame timestamp may precede a key event in the same task.
    // Never subtract already applied travel when the clocks interleave.
    this.last = Math.max(this.last, now)
    const elapsed = this.last - this.since
    let total: number
    if (this.sign) total = this.sign * turnMotion(elapsed / 1000, this.cue, this.fine).angle
    else if (this.coast) {
      // Ease out at the incoming velocity. Use a finite tail so the last
      // fraction of a degree never drifts after the player has settled.
      const t = clamp(elapsed / this.duration)
      total = this.coast * (1 - (1 - t) ** 3)
      if (t >= 1) this.coast = 0
    } else return 0
    const change = total - this.applied
    this.applied = total
    return change === 0 ? 0 : change
  }

  // W/S can be pressed in the middle of a turn. Keep the time since
  // keydown, but apply the new stance's speed only to future travel.
  stance(cue: boolean, now: number) {
    const delta = this.advance(now)
    if (this.sign && cue !== this.cue) {
      this.cue = cue
      this.applied = this.sign * turnMotion((this.last - this.since) / 1000, cue, this.fine).angle
    }
    return delta
  }

  change(key: string, down: boolean, fine: boolean, cue: boolean, now: number) {
    if (key !== 'shift') {
      if (!turnSide(key) || down === this.held.has(key)) return 0
      if (down) this.held.add(key)
      else this.held.delete(key)
    }
    now = Math.max(now, this.last)
    let delta = this.advance(now)
    const left = this.held.has('a') || this.held.has('arrowleft')
    const right = this.held.has('d') || this.held.has('arrowright')
    const sign = Number(left) - Number(right)
    if (sign === this.sign && fine === this.fine) return delta

    // A reversal, a simultaneous A+D, or Shift brakes the prior turn.
    this.coast = 0
    if (!this.held.size && this.sign && !this.fine && !fine) {
      const speed = turnMotion((now - this.since) / 1000, this.cue, false).speed
      this.duration = 78 + 96 * clamp(speed / .5)
      this.coast = this.sign * speed * this.duration / 3000
    }
    if (down && sign && sign !== this.sign) delta += sign * (fine ? .000075 : cue ? .00022 : .00029)
    this.since = now
    this.sign = sign
    this.applied = 0
    this.cue = cue
    this.fine = fine
    return delta
  }
}
