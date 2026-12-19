// Classic worker. Inputs are decoded samples at the actual AudioContext rate.
// The room owns the worker so cancelling also stops an in-flight analysis.
"use strict"

const {abs, ceil, cos, exp, floor, max, min, PI, round, sin, sqrt} = Math
const HZ = 200 // 5 ms transient timing independent of source sample rate
const unknown = {bpm: 120, offset: 0, confidence: 0}

function levels(left, rate, right = left) {
  const energy = []
  let total = 0
  for (let start = 0; start < left.length; start += rate) {
    const end = min(start + rate, left.length)
    let sum = 0
    for (let i = start; i < end; i++) {
      sum += (left[i] * left[i] + right[i] * right[i]) * .5
    }
    total += sum
    energy.push(sqrt(sum / (end - start)))
  }
  const sorted = energy.slice().sort((a, b) => a - b)
  const strong = max(.0001, sorted[floor(sorted.length * .95)] || 0)
  return {rms: sqrt(total / max(1, left.length)), energy: energy.map(e => min(1, e / strong))}
}

// Follow increases in bass, full-band and high-frequency energy. A short
// refractory interval collapses the multiple attacks of a clap or a flam.
function transients(pcm, rate, right) {
  const n = ceil(pcm.length * HZ / rate)
  const flux = new Float32Array(n)
  const power = new Float64Array((n + 1) * 3)
  const alpha = 1 - exp(-2 * PI * 160 / rate)
  let low = 0, last = 0, lowR = 0, lastR = 0
  let bass = 0, body = 0, treble = 0, average = 0
  for (let t = 0, i = 0; t < n; t++) {
    const end = min(pcm.length, round((t + 1) * rate / HZ))
    let b = 0, m = 0, h = 0
    for (; i < end; i++) {
      const x = pcm[i]
      low += alpha * (x - low)
      b += low * low
      m += x * x
      h += (x - last) ** 2
      last = x
      // Sum powers, so an out-of-phase stereo transient cannot disappear.
      if (right) {
        const y = right[i]
        lowR += alpha * (y - lowR)
        b += lowR * lowR
        m += y * y
        h += (y - lastR) ** 2
        lastR = y
      }
    }
    power[t*3+3] = power[t*3] + b
    power[t*3+4] = power[t*3+1] + m
    power[t*3+5] = power[t*3+2] + h
    b = sqrt(b); m = sqrt(m); h = sqrt(h)
    const rise = max(0, b - bass) + max(0, m - body) + 1.5 * max(0, h - treble)
    flux[t] = max(0, rise - 1.8 * average)
    average += .04 * (rise - average)
    bass = max(b, bass * .68)
    body = max(m, body * .68)
    treble = max(h, treble * .68)
  }
  const peaks = []
  for (let i = 0; i < n; i++) {
    if (flux[i] <= .0001) continue
    // A steady tone can beat against 5 ms frames. Require a real power
    // increase in at least one band across adjacent 80 ms windows.
    if (i >= 16) {
      let attack = false
      for (let j = i*3; j < i*3+3; j++) {
        const before = power[j] - power[j-48]
        const after = power[min(n*3 + j%3, j+48)] - power[j]
        if (after > 1.25 * before) attack = true
      }
      if (!attack) continue
    }
    let dominant = true
    for (let j = max(i - 10, 0); j <= min(i + 10, n - 1); j++) {
      if (flux[j] > flux[i]) { dominant = false; break }
    }
    if (dominant) peaks.push({t: i + .5, weight: flux[i]})
  }
  if (!peaks.length) return []
  const weights = peaks.map(p => p.weight).sort((a, b) => a - b)
  const top = weights[floor(weights.length * .95)]
  // Cap outliers so a single hot transient cannot determine the entire grid.
  return peaks.filter(p => p.weight > top * .08)
    .map(p => ({t: p.t, weight: min(1, sqrt(p.weight / top))}))
}

// Sparse autocorrelation. Prefer intervals reinforced at several multiples,
// so delayed eighths in a swung pattern don't become the quarter-note grid.
function findPeriod(peaks) {
  const histogram = new Float32Array(4 * HZ)
  for (let i = 0; i < peaks.length; i++) {
    for (let j = i + 1; j < peaks.length; j++) {
      const d = peaks[j].t - peaks[i].t
      if (d >= histogram.length) break
      histogram[d] += peaks[i].weight * peaks[j].weight
    }
  }
  const count = d => histogram[d] + .86 * (histogram[d-1] + histogram[d+1])
    + .56 * (histogram[d-2] + histogram[d+2]) + .25 * (histogram[d-3] + histogram[d+3])
  let best = 0, period = 100
  for (let lag = 67; lag <= 176; lag++) {
    const evidence = count(lag) + .65 * count(2 * lag) + .45 * count(3 * lag) + .3 * count(4 * lag)
    const score = evidence / (1 + .000025 * (lag - 100) ** 2)
    if (score > best) { best = score; period = lag }
  }
  return period
}

function beatGrid(pcm, rate, right) {
  const peaks = transients(pcm, rate, right)
  if (peaks.length < 8) return unknown
  const coarse = findPeriod(peaks)
  const span = peaks.at(-1).t - peaks[0].t
  const bins = new Float32Array(32)
  // A fraction of a BPM matters on long songs. Search fine enough that the
  // phase moves by at most one bin over the full recording between trials.
  const step = min(.25, coarse * coarse / (span * bins.length))
  let period = coarse, offset = 0, best = 0
  for (let lag = coarse - 1; lag <= coarse + 1; lag += step) {
    bins.fill(0)
    for (const p of peaks) bins[round(p.t / lag * 32) & 31] += p.weight
    for (let i = 0; i < bins.length; i++) {
      const score = bins[i] + .7 * (bins[(i+1)&31] + bins[(i+31)&31])
      if (score > best) { best = score; period = lag; offset = i * lag / 32 }
    }
  }
  // Fit the attacks nearest this phase to a single clock. Never round the
  // result to an integer BPM before scheduling.
  for (let pass = 0; pass < 2; pass++) {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0
    for (const {t, weight} of peaks) {
      const x = round((t - offset) / period)
      if (abs(t - offset - x * period) > 7) continue
      sw += weight; sx += weight * x; sy += weight * t
      sxx += weight * x * x; sxy += weight * x * t
    }
    if (sw * sxx - sx * sx < .001) return unknown
    period = (sw * sxy - sx * sy) / (sw * sxx - sx * sx)
    offset = (sy - period * sx) / sw
  }
  offset = ((offset % period) + period) % period
  if (min(offset, period - offset) < 1.25) offset = 0

  // Penalize a convincing opening followed by drift or a tempo change.
  // Within each eight-beat block measure both beat coverage and the share
  // of transient power on the predicted beat. Ignore blocks of silence.
  const blocks = new Map()
  for (const {t, weight} of peaks) {
    const beat = round((t - offset) / period)
    const index = floor(beat / 8)
    if (!blocks.has(index)) blocks.set(index, {hits: 0, aligned: 0, total: 0})
    const block = blocks.get(index)
    const fit = min(1, max(0, (7 - abs(t - offset - beat * period)) / 4))
    block.hits += fit
    block.aligned += fit * weight ** 2
    block.total += weight ** 2
  }
  const endBeat = (pcm.length * HZ / rate - offset) / period
  const active = [...blocks].filter(([index, b]) =>
    index >= 0 && b.total > .5 && (index === 0 || endBeat - 8 * index >= 4))
  if (!active.length) return unknown
  const scores = active.map(([, b]) => .6 * min(1, b.hits / 8) + .4 * min(1, 2 * b.aligned / b.total))
    .sort((a, b) => a - b)
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length
  // Related tempo changes (e.g. 120 to 180) share some strong onsets.
  // Discount a grid that misses too many beats across the entire song.
  const coverage = active.reduce((sum, [, b]) => sum + min(8, b.hits), 0) / (8 * active.length)
  const confidence = (.55 * mean + .45 * scores[floor(scores.length * .2)]) * min(1, span / period / 8, coverage / .8)
  return {bpm: 60 * HZ / period, offset: offset / HZ, confidence}
}

// Afterglow Circuit • A minor • 120 BPM. Original score and synthesis.
// Render each distinct note once. The 36-bar performance uses no samples,
// network, live oscillators or clocks outside the room's audio graph.
function demo(rate) {
  const left = new Float32Array(72 * rate), right = new Float32Array(left.length)
  const voices = new Map()
  let seed = 1219
  function noise() {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  const tau = 2 * PI
  function voice(name, note, duration) {
    const key = [name, note, duration].join("/")
    if (voices.has(key)) return voices.get(key)
    const samples = new Float32Array(round(duration * rate))
    const omega = tau * 440 * 2 ** ((note - 69) / 12)
    let prev = 0
    for (let i = 0; i < samples.length; i++) {
      const t = i / rate, p = t * omega
      let x
      if (name === "tine") {
        x = sin(p + 1.55 * exp(-10*t) * sin(3.002*p)) * exp(-3*t)
      } else if (name === "pad") {
        x = (sin(p) + .62*sin(p*1.004) + .19*sin(2*p)) * .52 * min(1, t*3) * exp(-.52*t)
      } else if (name === "bass") {
        x = (.78*sin(p) + .25*sin(2*p) + .12*sin(3*p)) * min(1, t*90) * exp(-1.6*t)
      } else if (name === "kick") {
        x = sin(tau * (51*t + 1.94*(1-exp(-64*t)))) * exp(-11*t)
      } else {
        const n = noise()
        x = name === "rim"
          ? (.52*(n - prev) + .62*sin(tau*198*t)) * exp(-23*t)
          : (n - prev) * exp(-47*t)
        prev = n
      }
      samples[i] = x * min(1, t*700) * min(1, (duration-t)*24)
    }
    voices.set(key, samples)
    return samples
  }
  function hit(beat, name, note, duration, gain, pan = 0) {
    const samples = voice(name, note, duration)
    const start = round(beat * rate / 2), n = min(left.length - start, samples.length)
    const l = gain * sqrt(1-pan), r = gain * sqrt(1+pan)
    for (let i = 0; i < n; i++) {
      left[start + i] += l * samples[i]
      right[start + i] += r * samples[i]
    }
  }

  const chords = [[33,57,60,64,71], [29,57,60,64,65], [36,55,59,62,64], [31,55,57,62,67]]
  const hook = [
    [76, 72, 71, 69, 76, 79], [81, 76, 72, 69, 67, 72],
    [74, 76, 79, 76, 74, 71], [69, 71, 74, 67, 71, 74]
  ]
  for (let bar = 0; bar < 36; bar++) {
    const start = bar * 4, chord = chords[bar % 4]
    const refrain = (bar >= 12 && bar < 20) || (bar >= 24 && bar < 32)
    const groove = (bar >= 4 && bar < 20) || (bar >= 24 && bar < 32)
    const ending = bar >= 32
    for (let j = 1; j <= 4; j++) hit(start, "pad", chord[j], 2.7, .073, j % 2 ? -.45 : .45)
    for (const [i, time] of [0, .5, 1.5, 2.25, 2.75, 3.5].entries()) {
      if (!refrain && i % 2) continue
      const note = hook[bar % 4][i]
      const velocity = i === 0 ? .225 : i % 2 ? .138 : .18
      hit(start + time, "tine", note, 1.35, velocity, -.1)
      hit(start + time + .75, "tine", note, 1.35, velocity * .29, .68)
      hit(start + time + 1.5, "tine", note, 1.35, velocity * .13, -.7)
    }
    if (groove) {
      hit(start, "bass", chord[0], .69, .26)
      hit(start + 1.5, "bass", chord[0] + 12, .19, .17)
      hit(start + 2, "bass", chord[0], .63, .24)
      if (refrain) hit(start + 3.5, "bass", chord[0] + 7, .21, .19)
      for (const beat of (refrain ? [0,1,2,3] : [0,2])) hit(start + beat, "kick", 0, .37, .48)
      for (const beat of [1,3]) hit(start + beat + .014, "rim", 0, .21, .18, .16)
      for (const beat of [.5,1.5,2.5,3.5]) hit(start + beat, "hat", 0, .11, .073, -.3)
    } else if (!ending && bar < 4) {
      hit(start, "kick", 0, .37, .32)
      hit(start + 2, "kick", 0, .37, .23)
    }
  }
  let peak = .001
  for (let i = 0; i < left.length; i++) peak = max(peak, abs(left[i]), abs(right[i]))
  for (let i = 0; i < left.length; i++) {
    const gain = .81 / peak * min(1, (left.length - i) / (3 * rate))
    left[i] *= gain
    right[i] *= gain
  }
  return {channels: [left, right], analysis: {...levels(left, rate, right), bpm: 120, offset: 0, confidence: 1}}
}

self.onmessage = ({data: {type, rate, pcm, right}}) => {
  if (type === "demo") {
    const result = demo(rate)
    self.postMessage(result, result.channels.map(c => c.buffer))
  } else if (type === "analyze") {
    const info = levels(pcm, rate, right)
    self.postMessage({...info, ...(info.rms < .0001 ? unknown : beatGrid(pcm, rate, right))})
  }
}
