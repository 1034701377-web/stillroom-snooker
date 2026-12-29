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
const cruise = (cue: boolean) => .492 * (cue ? 1 : 1.24)
const sweepStart = .14, cruiseStart = .30
// Classify short corrections consistently through their release.
const tapTime = .09

/** Travel since keydown, excluding the instantaneous nudge. Integrate the
 * speed curve in seconds so a delayed frame can span any number of phases. */
export function turnMotion(seconds: number, cue: boolean, fine: boolean) {
  const lead = .016
  const t = Math.max(0, seconds - lead)
  if (fine) {
    const u = Math.min(t, .24)
    return { angle: .003 * t + .004 * (u * u / .48 + t - u), speed: 0 }
  }

  // Ease into the same small adjustment in both stances. Only a sustained
  // turn needs the extra walking speed of the standing view.
  const accel = 1.2
  const rise = Math.min(t, lead)
  const initial = accel * rise * rise / (2 * lead)
  const slow = Math.max(0, Math.min(seconds, sweepStart) - 2 * lead)
  const speed = initial + accel * slow
  const angle = initial * rise / 3 + (initial + speed) * slow / 2
  if (seconds <= sweepStart) return { angle, speed }

  // Cubic Hermite velocity joins the slow ramp to cruise with matching
  // acceleration at both ends. Integrate the same cubic for travel.
  const span = cruiseStart - sweepStart
  const u = Math.min(1, (seconds - sweepStart) / span)
  const top = cruise(cue), gain = top - speed
  const a = accel * span, b = 3 * gain - 2 * a, c = a - 2 * gain
  return {
    speed: speed + u * (a + u * (b + u * c)),
    angle: angle + span * u * (speed + u * (a / 2 + u * (b / 3 + u * c / 4)))
      + top * Math.max(0, seconds - cruiseStart)
  }
}

function release(held: number, cue: boolean, sign: number) {
  const { speed } = turnMotion(held, cue, false)
  if (!speed) return

  // Light taps brake under drag and a little constant friction. Solve for
  // the instant velocity reaches zero, even if no frame lands near it.
  const decay = .085, friction = .011
  const tapDuration = decay * Math.log1p(speed / friction)

  // Fade the tap brake out over 80 ms. Most of the change is near the
  // start of the sweep, with zero slope at either end of the transition.
  const x = clamp((held - .15) / .08)
  const blend = 1 - (1 - x) ** 6 * (1 + 6 * x)
  const duration = (1 - blend) * tapDuration + blend * .45
  const carry = speed * (1 - (speed / cruise(cue)) ** 2)
  return {
    duration, fine: held < tapTime,
    angle(seconds: number) {
      const t = Math.min(seconds, tapDuration)
      const tap = -decay * (speed + friction) * Math.expm1(-t / decay) - friction * t
      if (!blend) return sign * tap

      // Integrate v(1-u)³(1+3u) + 6·carry·u²(1-u)². The second term
      // softens braking mid-ramp. With carry in [0, v] speed never rises.
      const u = Math.min(seconds / duration, 1)
      const left = 1 - u
      const roll = .4 * speed * (1 - left ** 4 * (1 + 1.5 * u))
      const shoulder = .2 * carry * (1 - left ** 3 * (1 + 3 * u + 6 * u * u))
      return sign * ((1 - blend) * tap + blend * duration * (roll + shoulder))
    }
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
  private coast?: ReturnType<typeof release>

  get active() { return !!(this.sign || this.coast) }

  // A nudge should never blur the very edge the player is judging.
  // Keep its short release in the same category as the press.
  get motion(): 'fine' | 'sweep' | undefined {
    if (!this.active) return
    if (this.coast) return this.coast.fine ? 'fine' : 'sweep'
    return this.fine || (this.last - this.since) / 1000 < tapTime ? 'fine' : 'sweep'
  }

  cancel() {
    this.coast = undefined
    this.sign = this.applied = 0
    this.last = 0
    this.held.clear()
  }

  advance(now: number) {
    // The frame timestamp may precede a key event in the same task.
    // Never subtract already applied travel when the clocks interleave.
    this.last = Math.max(this.last, now)
    const elapsed = (this.last - this.since) / 1000
    let total: number
    if (this.sign) total = this.sign * turnMotion(elapsed, this.cue, this.fine).angle
    else if (this.coast) {
      total = this.coast.angle(elapsed)
      if (elapsed >= this.coast.duration) this.coast = undefined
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
    this.coast = !this.held.size && this.sign && !this.fine && !fine
      ? release((now - this.since) / 1000, this.cue, this.sign) : undefined
    if (down && sign && sign !== this.sign) delta += sign * (fine ? .000075 : cue ? .00022 : .00029)
    this.since = now
    this.sign = sign
    this.applied = 0
    this.cue = cue
    this.fine = fine
    return delta
  }
}
