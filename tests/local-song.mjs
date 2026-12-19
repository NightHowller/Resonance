// Neon Kite • original test recording • D Dorian • 100 BPM • first beat 145 ms.
// Build a real local stereo WAV without shipping recordings in the installer.
import {writeFileSync} from "node:fs"

const path = process.argv[2]
if (process.argv.length !== 3 || !path || !/\.wav$/i.test(path)) {
  throw Error("Usage: node tests/local-song.mjs <new .wav path>")
}

const rate = 48000, seconds = 25, frames = rate * seconds
const l = new Float32Array(frames), r = new Float32Array(frames)
const {PI, exp, sin, cos, min, max, sqrt, abs, round} = Math
const tau = 2 * PI
function note(beat, midi, length, level, pan, synth) {
  const start = round((.145 + beat * .6) * rate)
  const omega = tau * 440 * 2 ** ((midi - 69) / 12)
  for (let i = 0; i < length * rate && i + start < frames; i++) {
    const t = i / rate
    const x = synth(t, t * omega) * level * min(1, t*900, (length - t)*40)
    l[start + i] += x * sqrt(1-pan)
    r[start + i] += x * sqrt(1+pan)
  }
}

function drum(t) {
  return sin(tau * (57*t + 1.5 * (1-exp(-73*t)))) * exp(-12*t)
}
function claves(t) {
  return (sin(2254*t) + .57*cos(3601*t) + .36*sin(7649*t)) * exp(-36*t)
}
function organ(t, p) {
  return (.55*sin(p) + .32*sin(2.008*p) + .18*sin(3*p)) * min(1,t*30) * exp(-2*t)
}
function marimba(t, p) {
  return (sin(p + .2*sin(p*2)) + .42*cos(4.02*p)*exp(-16*t)) * exp(-5*t)
}
function low(t, p) {
  return (.85*sin(p) + .25*sin(2*p) + .12*sin(3*p)) * min(1,t*80) * exp(-2.8*t)
}

const score = [
  // Bass, chord, and five-note call or response.
  [38, [53, 60, 64], [69, 72, 74, 76, 72]],
  [31, [55, 59, 65], [71, 67, 69, 71, 74]],
  [36, [52, 59, 62], [76, 72, 69, 67, 64]],
  [33, [55, 60, 64], [67, 69, 72, 76, 79]]
]
for (let bar = 0; bar < 10; bar++) {
  const [root, chord, motif] = score[bar === 9 ? 0 : bar % 4]
  const b = 4 * bar
  const dynamics = bar === 4 || bar === 8 ? .46 : 1
  for (let i = 0; i < 4; i++) {
    note(b+i, 0, .4, (i === 0 ? .65 : .55) * dynamics, 0, drum)
    if (i % 2) note(b+i, 0, .14, .14 * dynamics, -.08, claves)
    if (bar !== 8) note(b+i+.5, 0, .1, .068 * dynamics, .38, claves)
  }
  if (bar !== 8) {
    for (const time of [0, 1.75, 2.5, 3.25]) {
      note(b+time, root + (time === 2.5 ? 12 : 0), .4, .23*dynamics, 0, low)
    }
  }
  for (const midi of chord) {
    note(b+.5, midi, .67, .128, -.34, organ)
    if (bar !== 4) note(b+2, midi, .89, .107, -.34, organ)
  }
  for (const [i, time] of [0, .75, 1.5, 2.25, 3].entries()) {
    const pitch = bar === 9 && i === 4 ? 74 : motif[i]
    note(b+time, pitch, .8, .225, .16, marimba)
    note(b+time+.75, pitch, .63, .064, -.72, marimba)
  }
}

const wav = Buffer.alloc(44 + frames*4)
wav.write("RIFF")
wav.writeUInt32LE(wav.length - 8, 4)
wav.write("WAVEfmt ", 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(2, 22)
wav.writeUInt32LE(rate, 24)
wav.writeUInt32LE(rate*4, 28)
wav.writeUInt16LE(4, 32)
wav.writeUInt16LE(16, 34)
wav.write("data", 36)
wav.writeUInt32LE(frames*4, 40)
let peak = 0
for (let i = 0; i < frames; i++) peak = max(peak, abs(l[i]), abs(r[i]))
for (let i = 0; i < frames; i++) {
  wav.writeInt16LE(round(28800 * l[i]/peak), 44 + i*4)
  wav.writeInt16LE(round(28800 * r[i]/peak), 46 + i*4)
}
writeFileSync(path, wav, {flag:"wx"})
