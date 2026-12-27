import type { Impact, Shot } from '../game/types.ts'

type Sound = 'cue' | Impact['kind']
type Mode = [hz: number, amplitude: number, decayMs: number]

function noise(seed: number) {
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648)
}

// Build each short, dry sample once. A contact excites several inharmonic
// resonances. The noisy part is the much shorter surface contact or rubbing.
function synthesize(ctx: AudioContext, kind: Sound) {
  const rate = 44100
  const ms = rate / 1000
  const length = { cue: 130, ball: 55, cushion: 130, pot: 440, cloth: 80, off: 185 }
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
      // Leather tip, then the shaft and ferrule.
      rub(0, 1.33, 450, 7400, .13, 1.52)
      knock(.23, 1, [[191, .18, 22], [364, .28, 15], [711, -.37, 7.5], [1120, .51, 5.4],
        [1565, .4, 3.1], [2360, -.34, 2.2], [3980, .31, 1.3], [6050, .15, .68]])
      rub(.8, .65, 360, 3000, .3, 6.2)
      break
    case 'ball':
      knock(0, 1, [[780, .25, 3.3], [1220, -.32, 2.8], [2060, .52, 2.2],
        [3090, .74, 1.75], [4330, .51, .94], [5870, -.46, .73], [8460, .31, .46], [12430, .19, .23]])
      rub(0, 1.9, 1120, 13400, .05, .92)
      rub(.12, .8, 920, 6800, .2, 3.5)
      knock(.67, 1, [[267, -.095, 11], [579, .14, 6]])
      break
    case 'cushion':
      rub(0, 1.55, 130, 2510, .47, 5.7)
      knock(.25, 1, [[124, .57, 17], [220, .56, 11], [389, -.36, 9],
        [628, .23, 5], [1030, .17, 3], [1920, -.1, 1.4]])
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
      knock(0, .64, lip)
      rub(0, .72, 110, 1800, 3, 18)
      rub(14, .46, 120, 1450, 2, 13)
      rub(45, .39, 80, 1700, 6, 18)
      rub(71, .22, 160, 2400, 8, 17)
      knock(103, 1, drop)
      rub(103, 1.25, 330, 4900, .3, 4)
      rub(104, .41, 140, 2050, 8, 32)
      knock(184, .58, lip)
      rub(184, .88, 245, 4100, .2, 3.1)
      knock(239, .22, drop)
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
// Only triggered sounds pass through it. There is no running noise source.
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
    this.play('cue', .055 + .48 * force, .87 + .21 * force, pan)
  }

  impact(event: Impact, pan: number): void {
    if (!this.enabled || !this.audio) return
    const { kind, speed } = event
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
    const peak = kind === 'ball' ? .68 : kind === 'cushion' ? .35 : .27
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
    if (!this.audio) return
    const { ctx, output } = this.audio
    const now = ctx.currentTime
    output.gain.setTargetAtTime(0, now, .0015)
    for (const voice of this.voices) voice.stop(now + .011)
    this.voices.clear()
    this.burstStart = -1
  }
}
