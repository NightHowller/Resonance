// The recording, sequencer and voices advance on this one integer frame counter.
// Time never comes from a UI message, except when choosing a seek destination.
const rate = sampleRate, tau = 2 * Math.PI
const ramp = Math.round(.008 * rate)
const silent = {preset: "Manual", slots: [.68, .52, .55, .5].map(gain => ({sound: "", gain, mute: false, solo: false}))}
const bassLine = [55, 55, 82.407, 55, 55, 65.406, 55, 49]
// A minor, F, C, G. Only the bundled 120 BPM score has known chords.
const roots = [55, 43.654, 65.406, 48.999]
const fifths = [1, 1, 1.4983, 1, 1, 2, 1, 1.4983]
const clamp = x => Math.min(1, Math.max(0, x))
const smooth = x => x * x * (3 - 2 * x)
const mod = (x, period) => x - period * Math.floor(x / period)

// Stateless, band-shaped noise. Seeking to a frame reproduces the same grains.
function noise(i) {
  let n = Math.imul(i, 0x45d9f3b)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return (n ^ (n >>> 16)) / 2147483648
}
function cloud(t) {
  const i = Math.floor(t), x = smooth(t - i)
  return (1 - x) * noise(i) + x * noise(i + 1)
}
function decay(t, k, end) {
  return Math.min(1, t * 1400) * Math.exp(-t * k) * clamp((end - t) * 180)
}
function tap(t, end) {
  return decay(t, 69, end) * (.52 * Math.sin(10400 * t) + .48 * cloud(t * 18100))
}
function snap(t, end) {
  return decay(t, 33, end) * (.7 * cloud(13500 * t) + .3 * Math.sin(1210 * t))
}

// All eight instruments are synthesized here. A voice always releases before
// its next step, even on a corrected double-time grid.
function voice(sound, beat, period, seconds, fill, demo) {
  if (sound === "air" || sound === "haze") {
    const swell = .09 + .91 * smooth(clamp(.33 + cloud(.39 * seconds + 31)))
    return swell * (sound === "air"
      ? .34 * (cloud(8700 * seconds) - cloud(3500 * seconds))
      : .49 * cloud(740 * seconds) + .18 * cloud(4300 * seconds))
  }
  if (beat < 0) return 0
  const half = period / 2, step = Math.floor(beat * 2) % 8
  const t = mod(beat, .5) * period
  switch (sound) {
    case "tick":
    case "break": {
      if (fill) {
        const len = fill === 2 && beat % 4 >= 3 ? .125 : .25
        const f = mod(beat, len) * period
        return (t < period / 4 ? 1 : .47) * snap(f, period * len)
      }
      if (sound === "tick") {
        if (step % 2) return step % 4 === 3 ? .43 * tap(t, half) : 0
        return (step % 4 === 2 ? .82 : 1) * tap(t, half)
      }
      if (step === 2 || step === 6) return snap(t, half)
      if (step % 2 && step !== 5) return .57 * tap(t, half)
      const phase = tau * (54 * t + 2.7 * (1 - Math.exp(-t * 51)))
      return .94 * decay(t, 18, half) * Math.sin(phase)
    }
    case "sub":
    case "pulse": {
      const bass = sound === "sub"
      const age = bass ? mod(beat, 2) * period : t
      const len = bass ? period * 2 : half
      const root = roots[Math.floor((seconds - age + .5 / rate) / 2) & 3]
      const hz = demo ? root * (bass ? 1 : fifths[step]) : bass ? 55 : bassLine[step]
      const phase = tau * hz * age
      const env = clamp(age * 135) * clamp((len - age) * 65) * Math.exp(-age * (bass ? 2.7 : 10))
      return env * (bass || step % 2 ? 1 : .46) * (.69 * Math.sin(phase) + .19 * Math.sin(phase * 2))
    }
    case "echo":
      return step < 4 ? 0 : (8 - step) / 4 * decay(t, 29, half) * (cloud(4900 * t) + .27 * tap(t, half))
    case "slice": {
      if (step !== 7 && step !== 2) return 0
      const pos = mod(beat * (step === 7 ? 8 : 4), 1)
      return .58 * smooth(pos) * clamp((1 - pos) * 10) * cloud(12500 * t)
    }
    default: return 0
  }
}

function arrangement(mix, grid, frame, old) {
  const auto = mix.preset !== "Manual"
  const solo = mix.slots.some(s => s.solo)
  const gains = mix.slots.map(s => !s.sound || s.mute || (solo && !s.solo) ||
    (auto && grid.confidence < .65 && s.sound !== "air" && s.sound !== "haze") ? 0 : clamp(s.gain))
  const beatFrames = 60 * rate / grid.bpm
  const origin = grid.offset * rate
  const combo = grid.confidence >= .65 && ["tick", "pulse", "haze"].every((sound, i) =>
    gains[i] && mix.slots[i].sound === sound)
  const start = combo ? (old?.start ?? Math.ceil((frame - origin - .5) / (4 * beatFrames)) * 4) : null
  return {mix, auto, gains, beatFrames, origin, start, empty: !gains.some(Boolean)}
}
function bonus(a, beat) {
  return a.start !== null && beat >= a.start && beat < a.start + 8
}

// Smooth knee only on the processed signal. Settled dry and empty arrangements
// pass the original PCM through without touching the samples.
function ceiling(value) {
  const over = Math.abs(value) - .86
  return over <= 0 ? value : Math.sign(value) * (.86 + .11 * over / (.11 + over))
}

class RemixEngine extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = 0
    this.playing = this.stopped = this.dry = false
    this.levels = new Float32Array(4)
    this.port.onmessage = ({data}) => this.command(data)
  }

  command(m) {
    if (this.stopping) return
    switch (m.type) {
      case "init":
        this.demo = !!m.demo
        this.left = m.channels[0]
        this.right = m.channels[1] || this.left
        this.grid = this.analysis = m.analysis
        this.scale = Math.max(.085, Math.min(.48, m.analysis.rms * 2.65))
        this.frame = this.locate(m.seconds)
        this.active = arrangement(m.mix, this.grid, this.frame)
        this.wet = +!this.active.empty
        this.resetPower()
        this.report()
        break
      case "play":
        if (!this.playing && (this.frame > 0 || this.lastL !== undefined)) this.restart = ramp
        if (this.frame === this.left.length) this.seek(0)
        this.playing = true
        this.report()
        break
      case "pause":
        if (this.playing) this.restart = ramp
        this.playing = false
        this.report()
        break
      case "stop":
        if (this.playing) this.restart = ramp
        this.playing = false
        this.stopping = true
        this.left = this.right = null
        if (!this.restart) this.finish()
        break
      case "seek": this.seek(m.seconds); break
      case "replay":
        this.moves = m.moves.slice().sort((a, b) => a.at - b.at)
        this.pending = null
        this.playing = true
        this.seek(0)
        break
      case "mix":
        this.moves = null
        this.schedule(m.mix, m.quantize, m.request)
        break
      case "grid":
        this.grid = m.grid
        this.change(arrangement(this.active.mix, this.grid, this.frame))
        if (this.pending) this.schedule(this.pending.mix, this.pending.quantize, this.pending.request)
        this.report()
        break
      case "dry":
        this.dry = m.dry
        if (!this.playing) this.wet = +(!this.dry && !this.active.empty)
        break
    }
  }

  finish() {
    this.stopped = true
    this.port.postMessage({type: "stopped"})
    this.port.close()
  }

  locate(seconds) {
    return Math.max(0, Math.min(this.left.length, Math.round(seconds * rate)))
  }

  resetPower() {
    this.dryPower = this.wetPower = Math.max(.0001, this.analysis.rms ** 2)
    this.match = 1
  }

  schedule(mix, quantize, request) {
    const {origin, beatFrames} = this.active
    const interval = beatFrames * quantize
    // Compute every boundary from the origin, never by accumulating rounded
    // durations. The half-frame bias skips an already rounded current boundary.
    const n = Math.floor((this.frame + .5 - origin) / interval) + 1
    const frame = Math.round(origin + n * interval)
    if (!this.playing || this.frame === this.left.length) {
      this.pending = null
      this.apply(mix, false, request)
      this.report()
      return
    }
    this.pending = {mix, quantize, request, frame: Math.min(frame, this.left.length)}
    this.port.postMessage({type: "queued", request, at: this.pending.frame / rate, mix})
  }

  seek(seconds) {
    this.frame = this.locate(seconds)
    this.resetPower()
    this.restart = ramp
    this.transition = 0
    this.levels.fill(0)
    if (this.moves) {
      this.cursor = 0
      this.active = arrangement(silent, this.grid, 0)
      while (this.cursor < this.moves.length && this.locate(this.moves[this.cursor].at) <= this.frame) {
        const move = this.moves[this.cursor++]
        this.active = arrangement(move.mix, this.grid, this.locate(move.at), this.active)
      }
      this.applied(true)
    } else if (this.pending) this.schedule(this.pending.mix, this.pending.quantize, this.pending.request)
    this.wet = +(!this.dry && !this.active.empty)
    if (this.frame === this.left.length) this.playing = false
    this.report()
  }

  change(next) {
    this.previous = this.active
    this.active = next
    this.transition = this.playing && !this.previous.empty ? ramp : 0
    if (!this.playing) this.wet = +(!this.dry && !next.empty)
  }

  apply(mix, replay, request) {
    this.change(arrangement(mix, this.grid, this.frame, this.active))
    this.applied(replay, request)
  }

  applied(replay, request) {
    this.port.postMessage({type: "applied", request, at: this.frame / rate, mix: this.active.mix, replay})
  }

  report() {
    const a = this.active, beat = (this.frame - a.origin) / a.beatFrames
    if (!this.playing) this.levels.fill(0)
    this.port.postMessage({type: "state", seconds: this.frame / rate, playing: this.playing,
      levels: Array.from(this.levels), fill: this.playing && bonus(a, beat) && !this.dry})
    this.untilReport = Math.round(rate / 24)
    this.levels.fill(0)
  }

  layers(a, amount) {
    if (a.empty || !amount) return 0
    const beat = (this.frame - a.origin) / a.beatFrames
    const seconds = this.frame / rate
    let fill = bonus(a, beat) ? 2 : 0
    if (a.auto) {
      const energy = this.analysis.energy, i = Math.floor(seconds)
      const e = energy[i] ?? 1
      const level = e + ((energy[i + 1] ?? e) - e) * (seconds - i)
      amount *= smooth(clamp((level - .08) / .68))
      const bars = a.mix.preset === "Subtle" ? 8 : 4
      if (!fill && beat >= 0 && Math.floor(beat / 4) % bars === bars - 1 && beat % 4 >= 3 &&
          (energy[Math.floor((this.frame - mod(beat, 1) * a.beatFrames) / rate)] ?? e) >= .72) fill = 1
    }
    let sum = 0
    for (let i = 0; i < 4; i++) {
      if (!a.gains[i]) continue
      const layer = amount * a.gains[i] * voice(a.mix.slots[i].sound, beat, a.beatFrames / rate, seconds, fill, this.demo)
      this.levels[i] = Math.max(this.levels[i], Math.min(1, Math.abs(layer) * this.wet * this.match * 6))
      sum += layer
    }
    return sum
  }

  process(_inputs, outputs) {
    if (this.stopped) return false
    if (!this.playing && !this.restart) return true
    const [left, right] = outputs[0]
    let inputPower = 0, outputPower = 0
    for (let i = 0; i < left.length; i++) {
      let l = 0, r = 0
      if (this.playing) {
        if (this.pending && this.frame >= this.pending.frame) {
          this.apply(this.pending.mix, false, this.pending.request)
          this.pending = null
        }
        while (this.moves && this.cursor < this.moves.length && this.locate(this.moves[this.cursor].at) <= this.frame)
          this.apply(this.moves[this.cursor++].mix, true)

        l = this.left[this.frame]
        r = this.right[this.frame]
        const target = !this.dry && !this.active.empty
        this.wet = clamp(this.wet + (target ? 1 : -1) / ramp)
        if (this.wet) {
          const fade = this.transition ? smooth(this.transition / ramp) : 0
          const layer = this.layers(this.active, this.scale * (1 - fade)) + (fade ? this.layers(this.previous, this.scale * fade) : 0)
          inputPower += l * l + r * r
          outputPower += (l + layer) ** 2 + (r + layer) ** 2
          l += this.wet * (ceiling((l + layer) * this.match) - l)
          r += this.wet * (ceiling((r + layer) * this.match) - r)
        }
        if (this.transition) this.transition--
      }
      // Slew through pause, resume, seek and EOF without advancing the
      // transport during pause or holding a synthetic loop at end of file.
      if (this.restart) {
        if (this.restart === ramp) {
          this.fromL = this.lastL || 0
          this.fromR = this.lastR || 0
        }
        const w = smooth(this.restart-- / ramp)
        l += w * (this.fromL - l)
        r += w * (this.fromR - r)
      }
      left[i] = this.lastL = l
      right[i] = this.lastR = r
      if (this.playing && ++this.frame === this.left.length) {
        this.playing = false
        this.restart = ramp
        if (this.pending) {
          this.apply(this.pending.mix, false, this.pending.request)
          this.pending = null
        }
        this.report()
      }
    }
    if (this.stopping && !this.restart) {
      this.finish()
      return false
    }
    if (this.playing && (this.untilReport -= left.length) <= 0) this.report()
    if (outputPower > 0) {
      // Half-second stereo power estimate; compensate added energy with one
      // linked gain, never boost the recording while comparing A/B.
      const k = 1 - Math.exp(-2 * left.length / rate)
      this.dryPower += k * (inputPower / (2 * left.length) - this.dryPower)
      this.wetPower += k * (outputPower / (2 * left.length) - this.wetPower)
      this.match = Math.max(.72, Math.min(1, Math.sqrt(this.dryPower / this.wetPower)))
    }
    return true
  }
}
registerProcessor("remix-engine", RemixEngine)
