import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {test} from "node:test"
import vm from "node:vm"

const worker = new URL("../apps/desktop/public/remix-analysis.js", import.meta.url)
let result
const self = {postMessage(value) {result = value}}
vm.runInNewContext(readFileSync(worker, "utf8"), {self})
function analyze(pcm, rate, right) {
  result = undefined
  self.onmessage({data: {type: "analyze", pcm, rate, right}})
  return result
}
function pattern(rate, {bpm = 120, seconds = 32, offset = .137, swing = false, change = null} = {}) {
  const pcm = new Float32Array(rate * seconds)
  function click(time, frequency, power) {
    const start = Math.round(time * rate)
    for (let i = 0; i < .055 * rate && start + i < pcm.length; i++) {
      const x = i / rate
      pcm[start + i] += power * Math.sin(2*Math.PI*x*frequency) * Math.exp(-68*x)
    }
  }
  for (let t = offset, beat = 0; t < seconds; beat++) {
    const step = 60 / (change && t >= seconds / 2 ? change : bpm)
    const power = (t < seconds / 4 ? .25 : .8) * (beat % 4 === 0 ? 1 : .8)
    click(t, beat % 2 ? 226 : 81, power)
    if (swing) click(t + step * 2/3, 1600, power * .44)
    t += step
  }
  return pcm
}
function checkGrid(grid, bpm, offset, duration) {
  const label = JSON.stringify({...grid, energy: undefined})
  assert.ok(grid.confidence >= .65 && grid.confidence <= 1, label)
  assert.ok(Math.abs(grid.offset - offset) < .011, label)
  assert.ok(Math.abs(grid.bpm / bpm - 1) * duration < .012, label)
}

for (const rate of [44100, 48000, 96000]) {
  test(`Straight 4/4, onset and energy changes at ${rate} Hz`, () => {
    const pcm = pattern(rate, {bpm: 127.35})
    const grid = analyze(pcm, rate)
    checkGrid(grid, 127.35, .137, 32)
    assert.equal(grid.energy.length, 32)
    assert.ok(grid.energy.every(x => x >= 0 && x <= 1))
    assert.ok(grid.energy[4] < grid.energy[14] / 2)
    assert.ok(grid.rms > 0 && grid.rms < .5)
  })
}
test("Swing subdivisions retain the quarter-note phase", () => {
  for (const bpm of [84, 103, 120, 147]) {
    checkGrid(analyze(pattern(44100, {bpm, swing: true}), 44100), bpm, .137, 32)
  }
})
test("Stereo RMS and grid survive a silent channel and opposite polarity", () => {
  const rate = 48000
  const right = pattern(rate)
  const mono = analyze(right, rate)
  const oneSide = analyze(new Float32Array(right.length), rate, right)
  const inverted = analyze(right.map(x => -x), rate, right)
  checkGrid(oneSide, 120, .137, 32)
  checkGrid(inverted, 120, .137, 32)
  assert.ok(Math.abs(oneSide.rms * Math.SQRT2 - mono.rms) < 1e-6)
  assert.ok(Math.abs(inverted.rms - mono.rms) < 1e-6)
  assert.equal("pcm" in oneSide || "right" in oneSide, false)
})
test("Ten minutes at a fractional tempo stay in time", () => {
  checkGrid(analyze(pattern(48000, {bpm: 113.48, seconds: 600}), 48000), 113.48, .137, 600)
})
test("Tempo changes, silence, sustained tones and noise do not enable the grid", () => {
  const rate = 44100
  for (const change of [89, 103, 135, 147, 160, 180]) {
    const grid = analyze(pattern(rate, {change}), rate)
    assert.ok(grid.confidence < .65, JSON.stringify(grid))
  }
  const pcm = new Float32Array(rate * 24)
  assert.equal(analyze(pcm, rate).confidence, 0)
  for (let i = 0; i < pcm.length; i++) pcm[i] = .5 * Math.sin(2*Math.PI*440*i/rate)
  assert.ok(analyze(pcm, rate).confidence < .65)
  let seed = 42
  for (let i = 0; i < pcm.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    pcm[i] = seed / 2147483648 - 1
  }
  assert.ok(analyze(pcm, rate).confidence < .65)
})
test("Frame and sample quantization do not turn sustained bass or test tones into drumbeats", () => {
  for (const rate of [44100, 48000, 96000]) {
    const pcm = new Float32Array(rate * 9)
    for (const hz of [33, 49, 65.4, 101, 200, 385, 999]) {
      for (let i = 0; i < pcm.length; i++) pcm[i] = Math.trunc(300 * Math.sin(2*Math.PI*hz*i/rate)) / 32768
      assert.ok(analyze(pcm, rate).confidence < .65, `${rate} Hz sampling / ${hz} Hz tone`)
    }
  }
})
test("Stereo demo, level bounds, quiet break and measured grid", () => {
  const rate = 48000
  self.onmessage({data: {type: "demo", rate}})
  const {channels: [l, r], analysis} = result
  assert.equal(l.length, rate * 72)
  assert.equal(r.length, l.length)
  checkGrid(analysis, 120, 0, 72)
  assert.ok(analysis.energy[41] < analysis.energy[51] * .7)
  assert.ok(analysis.rms > .05 && analysis.rms < .25)
  let peak = 0, sides = 0
  const mono = new Float32Array(l.length)
  for (let i = 0; i < l.length; i++) {
    peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]))
    sides += (l[i] - r[i]) ** 2
    mono[i] = .5 * (l[i] + r[i])
  }
  assert.ok(peak > .79 && peak < .82)
  assert.ok(sides / l.length > .00001)
  checkGrid(analyze(mono, rate), 120, 0, 72)
})
