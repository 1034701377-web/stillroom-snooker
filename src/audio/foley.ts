import type { Impact, Sample, Shot } from '../game/types.ts'

type Sound = 'cue' | 'jaw' | Impact['kind']
type Mode = [hz: number, amplitude: number, decayMs: number]

function noise(seed: number) {
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648)
}

// Build each short, dry sample once. A contact excites several inharmonic
// resonances. The noisy part is the much shorter surface contact or rubbing.
function synthesize(ctx: AudioContext, kind: Sound) {
  const rate = 44100
  const ms = rate / 1000
  const length = { cue: 130, ball: 55, cushion: 130, jaw: 90, leather: 85, pot: 440, cloth: 80, off: 185 }
  const buffer = ctx.createBuffer(1, Math.ceil(length[kind] * ms), rate)
  const data = buffer.getChannelData(0)
  const random = noise(274)

  function knock(at: number, level: number, modes: Mode[]) {
    const start = Math.round(at * ms)
    for (const [hz, amplitude, decay] of modes) {
      const omega = 2 * Math.PI * hz / rate
      const fall = Math.exp(-1 / (ms * decay))
      const end = Math.min(data.length, start + Math.ceil(7 * decay * ms))
      // A damped oscillator only needs one sine/cosine pair per mode.
      const a = 2 * fall * Math.cos(omega), b = fall * fall
      let previous = 0, current = level * amplitude * Math.sin(omega) * fall
      for (let i = start + 1; i < end; i++) {
        data[i] += current
        const next = a * current - b * previous
        previous = current
        current = next
      }
    }
  }

  function rub(at: number, level: number, low: number, high: number, attack: number, decay: number) {
    const start = Math.round(at * ms)
    const end = Math.min(data.length, start + Math.ceil(7 * decay * ms))
    const a = 1 - Math.exp(-2 * Math.PI * low / rate)
    const b = 1 - Math.exp(-2 * Math.PI * high / rate)
    const fall = Math.exp(-1 / (ms * decay))
    let bass = 0, treble = 0
    for (let i = start; i < end; i++) {
      const sample = random()
      bass += a * (sample - bass)
      treble += b * (sample - treble)
      data[i] += level * (treble - bass) * Math.min(1, (i - start) / (ms * attack))
      level *= fall
    }
  }

  switch (kind) {
    case 'cue':
      // A dusty scrape, compression of leather, then the wood flexing.
      rub(0, 1.62, 860, 8100, .08, .84)
      rub(.23, 1.55, 220, 3150, .29, 4.8)
      knock(.16, 1, [[354, .41, 7], [727, -.43, 4.6], [1187, .51, 3.2],
        [1731, .35, 2.5], [2655, -.28, 1.8], [3962, .27, 1.13], [5604, .12, .63]])
      knock(1.1, .8, [[157, .33, 16], [236, -.26, 12], [478, .26, 8], [893, -.12, 6]])
      rub(1.8, .89, 100, 1220, 1.3, 10)
      break
    case 'ball':
      // Two slightly detuned bodies share a brief, hard contact.
      knock(0, 1, [[910, .3, 2.7], [1543, -.38, 2.6], [2411, .49, 2.4],
        [3587, .59, 2.15], [4823, .45, 1.65], [6754, -.31, .89], [9267, .24, .44]])
      knock(.12, .68, [[2348, .5, 2.6], [3672, -.48, 2.05], [5097, .36, 1.47], [7572, .32, .68]])
      rub(0, 1.6, 1060, 11700, .045, .79)
      rub(.15, 1.15, 690, 5300, .22, 2.95)
      knock(.73, .9, [[264, -.18, 8], [571, .17, 5]])
      break
    case 'cushion':
      rub(0, 1.58, 180, 2420, .25, 3.9)
      rub(.7, 2.18, 64, 735, .9, 13)
      knock(.34, 1, [[96, .49, 19], [154, .52, 13], [267, -.45, 8.6],
        [457, .21, 6.4], [814, .16, 3.8], [1605, -.12, 1.65]])
      knock(3.8, .34, [[113, .6, 15], [316, -.31, 8], [766, .14, 3]])
      break
    case 'jaw':
      // Short facing on a hard backing, with less rail vibration.
      rub(0, 1.12, 230, 2840, .11, 2.7)
      knock(.17, 1, [[168, .47, 12], [311, -.4, 8.9], [543, .35, 5.6],
        [1064, .29, 3.2], [1692, -.18, 1.2]])
      rub(1.2, 1.38, 80, 934, .6, 7)
      break
    case 'leather':
      // The soft back lining catches the ball before it drops to the net.
      rub(0, 1.3, 96, 1650, .31, 4.8)
      rub(.8, 1.8, 138, 850, 1, 9)
      knock(.15, .82, [[118, .62, 10], [216, -.43, 7.3], [524, .22, 3.7]])
      break
    case 'cloth':
      rub(0, 1.4, 160, 3500, .2, 3.2)
      knock(.2, 1, [[167, .58, 10], [310, -.31, 7], [582, .19, 4], [1180, .22, 2]])
      break
    case 'off':
      knock(0, 1, [[94, .65, 24], [213, .61, 19], [327, -.4, 12], [920, .31, 7], [1810, .3, 3.3]])
      rub(.3, 1.25, 240, 4200, .5, 6.5)
      break
    case 'pot': {
      // Roll over the leather lip, fall into the net, then settle.
      const lip: Mode[] = [[262, .52, 11], [476, -.47, 8], [855, .35, 5], [1660, .33, 2.2]]
      const drop: Mode[] = [[117, .55, 19], [193, .52, 14], [346, -.46, 11],
        [719, .41, 6.7], [1272, .4, 3.1], [2115, -.22, 2.2], [3270, .16, 1.3]]
      knock(0, .24, lip)
      rub(0, .72, 110, 1800, 3, 18)
      rub(14, .46, 120, 1450, 2, 13)
      rub(45, .39, 80, 1700, 6, 18)
      rub(71, .22, 160, 2400, 8, 17)
      knock(117, .86, drop)
      rub(117, 1.43, 125, 2850, .6, 6.2)
      rub(120, .82, 92, 1610, 6, 38)
      knock(196, .38, lip)
      rub(196, .76, 183, 2700, .2, 4.1)
      knock(246, .16, drop)
      break
    }
  }
  let peak = 0
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
  for (let i = 0; i < data.length; i++) {
    data[i] *= Math.min(1, (data.length - 1 - i) / (ms * 3)) / peak
  }
  return buffer
}

// A short stereo impulse response keeps the sharpest contacts in the room.
function room(ctx: AudioContext) {
  const rate = ctx.sampleRate
  const impulse = ctx.createBuffer(2, Math.ceil(rate * .31), rate)
  const random = noise(87)
  const fall = Math.exp(-1 / (rate * .056))
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel)
    let gain = .03 * Math.sqrt(44100 / rate)
    let filtered = 0
    for (let i = Math.floor(.007 * rate); i < data.length; i++) {
      filtered += .55 * (random() - filtered)
      data[i] = gain * filtered
      gain *= fall
    }
    data[Math.round(rate * (.0037 + channel * .0008))] = -.21
    data[Math.round(rate * (.0098 - channel * .0012))] += .14
    data[Math.round(rate * (.016 + channel * .0016))] += .092
  }
  const reflections = ctx.createConvolver()
  reflections.normalize = false
  reflections.buffer = impulse
  return reflections
}

export class Foley {
  private enabled = true
  private audio?: { ctx: AudioContext, input: GainNode, output: GainNode }
  private samples = new Map<Sound, AudioBuffer>()
  private voices = new Set<AudioBufferSourceNode>()
  private burstStart = -1
  private burstSize = 0
  private baize?: AudioBuffer
  private rolling?: { source: AudioBufferSourceNode, gain: GainNode, pan: StereoPannerNode }
  private sample = 0

  /** Call from a pointer or key gesture, including when turning sound back on. */
  unlock(): void {
    if (!this.enabled || typeof AudioContext === 'undefined') return
    if (!this.audio) {
      let ctx: AudioContext
      try {
        ctx = new AudioContext({ latencyHint: 'interactive' })
      } catch {
        return // The device may have reached its limit on simultaneous contexts.
      }
      const input = ctx.createGain()
      const output = ctx.createGain()
      input.connect(output)
      input.connect(room(ctx)).connect(output)

      // Rare overlapping hits share the same peak ceiling. Leave ordinary
      // contacts linear and avoid the latency of a look-ahead compressor.
      const ceiling = ctx.createWaveShaper()
      ceiling.curve = Float32Array.from({ length: 257 }, (_, i) => {
        const x = i / 128 - 1
        return Math.abs(x) <= .7 ? x : Math.sign(x) * (.7 + .28 * Math.tanh((Math.abs(x) - .7) / .28))
      })
      output.connect(ceiling).connect(ctx.destination)
      this.audio = { ctx, input, output }
    }
    const { ctx } = this.audio
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.stop()
  }

  strike(shot: Shot, pan: number): void {
    if (shot.power <= 0) return
    this.burstStart = -1
    const force = Math.sqrt(shot.power)
    this.play('cue', .055 + .48 * force, .89 + .16 * force, pan)
  }

  // Drive a single fabric bed from the fastest ball still on the cloth.
  // Samples have irregular intervals near collisions. Use simulation time,
  // so pitch and level are independent of display refresh rate.
  roll(frames: Sample[], time: number, pan: number) {
    if (!this.enabled || !this.audio) return
    while (this.sample + 1 < frames.length && frames[this.sample + 1].t <= time) this.sample++
    const a = frames[this.sample], b = frames[this.sample + 1]
    if (!b) return this.silenceRoll()
    let speed = 0
    for (let i = 0; i < a.xyz.length; i += 3) {
      if (a.xyz[i + 1] < .025 || a.xyz[i + 1] > .028 || b.xyz[i + 1] < .025) continue
      speed = Math.max(speed, Math.hypot(b.xyz[i] - a.xyz[i], b.xyz[i + 2] - a.xyz[i + 2]) / (b.t - a.t))
    }
    const { ctx, input } = this.audio
    if (!this.rolling) {
      if (speed < .06) return
      if (!this.baize) {
        this.baize = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
        const data = this.baize.getChannelData(0), random = noise(819)
        let low = 0, mid = 0, high = 0
        for (let i = 0; i < data.length; i++) {
          const grain = random()
          low += .012 * (grain - low)
          mid += .07 * (grain - mid)
          high += .29 * (grain - high)
          data[i] = (mid - low + .18 * (high - mid)) * Math.min(1, i / 512, (data.length - i - 1) / 512)
        }
      }
      const source = ctx.createBufferSource(), gain = ctx.createGain(), stereo = ctx.createStereoPanner()
      source.buffer = this.baize
      source.loop = true
      gain.gain.value = 0
      source.connect(gain).connect(stereo).connect(input)
      source.start()
      this.rolling = { source, gain, pan: stereo }
      this.audio.output.gain.setTargetAtTime(1, ctx.currentTime, .003)
    }
    const level = Math.sqrt(Math.min(1, speed / 3.8))
    this.rolling.gain.gain.setTargetAtTime(.046 * level, ctx.currentTime, .045)
    this.rolling.source.playbackRate.setTargetAtTime(.46 + .77 * level, ctx.currentTime, .06)
    this.rolling.pan.pan.setTargetAtTime(pan * .44, ctx.currentTime, .075)
  }

  silenceRoll() {
    if (!this.rolling || !this.audio) return
    const now = this.audio.ctx.currentTime
    this.rolling.gain.gain.setTargetAtTime(0, now, .006)
    this.rolling.source.stop(now + .035)
    this.rolling = undefined
  }

  impact(event: Impact, pan: number): void {
    if (!this.enabled || !this.audio) return
    const { speed } = event
    const kind = event.kind === 'cushion' && event.pocket !== undefined ? 'jaw' : event.kind
    const force = Math.sqrt(Math.min(1, speed / 4.5))
    if (kind === 'pot' || kind === 'off') {
      this.play(kind, .21 + .17 * force, .91 + .16 * force, pan)
      return
    }
    if (speed < .035) return

    // Tight racks can create dozens of solver contacts in a single display
    // frame. Keep the leading crack and a short, progressively quieter scatter.
    const now = this.audio.ctx.currentTime
    if (now - this.burstStart > .025) {
      this.burstStart = now
      this.burstSize = 0
    }
    if (this.burstSize >= 6) return
    const n = this.burstSize++
    const peak = kind === 'ball' ? .58 : kind === 'cushion' ? .41 : kind === 'jaw' ? .35 : .22
    const delay = n === 0 ? 0 : n * .003 + Math.random() * .0018
    this.play(kind, peak * force / (1 + n * .48), .83 + .25 * force, pan, delay)
  }

  private play(kind: Sound, level: number, rate: number, pan: number, delay = 0) {
    if (!this.enabled || !this.audio) return
    const { ctx, input, output } = this.audio
    if (!this.samples.has(kind)) this.samples.set(kind, synthesize(ctx, kind))
    const source = ctx.createBufferSource()
    source.buffer = this.samples.get(kind)!
    source.playbackRate.value = rate * (.971 + Math.random() * .058)
    const gain = ctx.createGain()
    gain.gain.value = level
    const stereo = ctx.createStereoPanner()
    stereo.pan.value = pan * .72
    // A glancing contact has less high-frequency energy than a full hit.
    if (kind === 'ball' || kind === 'cue') {
      const filter = ctx.createBiquadFilter()
      filter.frequency.value = Math.min(.45 * ctx.sampleRate, 2800 + 22000 * level)
      filter.Q.value = -3
      source.connect(filter).connect(gain)
    } else source.connect(gain)
    gain.connect(stereo).connect(input)
    this.voices.add(source)
    source.onended = () => this.voices.delete(source)
    const now = ctx.currentTime
    // Let the master recover before the brief attack, even just after stop().
    output.gain.setTargetAtTime(1, now, .00035)
    source.start(now + .0015 + delay)
  }

  stop(): void {
    this.sample = 0
    this.silenceRoll()
    if (!this.audio) return
    const { ctx, output } = this.audio
    const now = ctx.currentTime
    output.gain.setTargetAtTime(0, now, .0015)
    for (const voice of this.voices) voice.stop(now + .011)
    this.voices.clear()
    this.burstStart = -1
  }
}
