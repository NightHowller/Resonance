import assert from "node:assert/strict"
import {readFileSync, writeFileSync} from "node:fs"
import {test} from "node:test"
import {compileFunction} from "node:vm"

// Drive the production worklet with Web Audio's zeroed, 128-frame output blocks.
// No OfflineAudioContext polyfill, UI clock or mock sequencer is involved.
const source = file => readFileSync(new URL("../apps/desktop/public/" + file, import.meta.url), "utf8")
const load = compileFunction(source("remix-engine.js"), ["AudioWorkletProcessor", "sampleRate", "registerProcessor"])
function mix(sounds = [], preset = "Manual", gains = []) {
  return {preset, slots: Array.from({length: 4}, (_, i) => ({
    sound: sounds[i] || "", gain: gains[i] ?? .7, mute: false, solo: false
  }))}
}
const tick = mix(["tick"])
const combo = mix(["tick", "pulse", "haze"])
const full = mix(["break", "sub", "air", "echo"], "Club", [.8, .5, .4, .45])
const glitch = mix(["tick", "", "haze", "slice"], "Glitch", [.6, 0, .55, .65])
const tone = (rate, duration, amplitude = .18, hz = 293.665) =>
  Float32Array.from({length: rate * duration}, (_, i) => amplitude * Math.sin(2 * Math.PI * hz * i / rate))
function rms(x) {
  return Math.sqrt(x.reduce((s, n) => s + n * n, 0) / x.length)
}
function peak(x) {
  return x.reduce((p, n) => Math.max(p, Math.abs(n)), 0)
}
function harness({rate = 48000, channels = [tone(rate, 5)], analysis, initial = mix(), seconds = 0, demo = false} = {}) {
  const events = []
  class Base {
    port = {postMessage: data => events.push(data), close() {}}
  }
  let engine
  load(Base, rate, (name, Processor) => {
    assert.equal(name, "remix-engine")
    engine = new Processor()
  })
  const send = (type, data = {}) => engine.port.onmessage({data: {type, ...data}})
  const last = type => events.findLast(e => e.type === type)
  function render(n) {
    const l = new Float32Array(n), r = new Float32Array(n)
    for (let i = 0; i < n; i += 128)
      assert.ok(engine.process([], [[l.subarray(i, i + 128), r.subarray(i, i + 128)]]))
    return [l, r]
  }
  send("init", {channels, seconds, demo, mix: initial, analysis: {
    bpm: 120, offset: 0, confidence: 1, rms: .127, energy: [1,1,1,1,1], ...analysis
  }})
  return {send, render, events, last, engine}
}

for (const rate of [44100, 48000, 96000]) {
  test("Exact empty and dry bypass, stereo " + rate, () => {
    const channels = [tone(rate, 1, .995), tone(rate, 1, .93, 122)]
    for (const initial of [mix(), full]) {
      const {send, render, last} = harness({channels, rate, initial})
      if (initial === full) send("dry", {dry: true})
      send("play")
      assert.deepEqual(render(rate), channels)
      assert.equal(last("state").playing, false)
      assert.equal(last("state").seconds, 1)
      assert.equal(peak(render(rate / 10)[0].slice(-100)), 0)
    }
  })
  test("No drift at fractional tempo and bar seeks, " + rate, () => {
    const bpm = 127.35, offset = .137
    const channels = [new Float32Array(rate * 130)]
    const {send, render, last} = harness({rate, channels, analysis: {bpm, offset}})
    send("play")
    for (const beat of [4, 64, 256]) {
      const boundary = Math.round(rate * (offset + beat * 60 / bpm))
      send("seek", {seconds: (boundary - 1) / rate})
      send("mix", {mix: tick, quantize: 4})
      assert.equal(last("queued").at, boundary / rate)
      render(128)
      assert.equal(last("applied").at, boundary / rate)
      send("mix", {mix: full, quantize: 4})
      assert.equal(last("queued").at, Math.round(rate * (offset + (beat + 4) * 60 / bpm)) / rate)
    }
    send("seek", {seconds: offset + .2})
    render(2 * rate)
    assert.equal(last("applied").mix, full)
    assert.equal(last("applied").at, Math.round(rate * (offset + 4 * 60 / bpm)) / rate)
  })
}

test("First sound is on the next beat; stopped transport doesn't leak a loop", () => {
  const rate = 48000, channels = [new Float32Array(2 * rate)]
  const {send, render, last, engine} = harness({rate, channels})
  send("play")
  render(12000)
  send("mix", {mix: tick, quantize: 1})
  assert.equal(last("queued").at, .5)
  assert.equal(peak(render(12000)[0]), 0)
  assert.ok(peak(render(128)[0]) > .015)
  assert.equal(last("applied").at, .5)
  send("pause")
  const paused = last("state").seconds
  assert.equal(peak(render(4800)[0].slice(480)), 0)
  send("play")
  assert.equal(last("state").seconds, paused)
  render(rate)
  send("pause")
  assert.equal(Math.round((last("state").seconds - paused) * rate), rate)
  send("stop")
  assert.equal(engine.process([], [[new Float32Array(512), new Float32Array(512)]]), false)
  assert.ok(last("stopped"))
})

test("Stop fades out before notifying the player it is safe to resume", () => {
  const {send, render, last, engine} = harness({channels: [new Float32Array(48000).fill(.6)]})
  send("play")
  render(128)
  send("stop")
  assert.ok(render(256)[0][255] > 0)
  assert.ok(!last("stopped"))
  const tail = new Float32Array(128)
  assert.equal(engine.process([], [[tail, new Float32Array(128)]]), false)
  assert.ok(last("stopped"))
  assert.ok(tail.at(-1) < .0001)
  assert.equal(engine.process([], []), false)
})

test("Muted/solo slots, confidence fallback, section dynamics and two-bar return", () => {
  function listen(initial, analysis, n = 96000) {
    const h = harness({initial, analysis, channels: [new Float32Array(n + 1)]})
    h.send("play")
    const audio = h.render(n)[0]
    return {audio, states: h.events.filter(e => e.type === "state")}
  }
  const one = structuredClone(full)
  one.slots[0].solo = true
  assert.deepEqual(listen(one).audio, listen(mix(["break"], "Club", [.8])).audio)
  one.slots[0].mute = true
  assert.equal(peak(listen(one).audio), 0)
  const uncertain = listen(full, {confidence: .3})
  assert.ok(uncertain.states.some(s => s.levels[2] > 0))
  assert.ok(uncertain.states.every(s => s.levels[0] + s.levels[1] + s.levels[3] === 0))
  const breathing = listen(glitch, {energy: [.02,.02,.95,.95]}, 3 * 48000)
  assert.equal(peak(breathing.audio.slice(0, 48000)), 0)
  assert.ok(peak(breathing.audio.slice(96000)) > .025)
  const {states} = listen(combo, {}, 6 * 48000)
  assert.ok(states.length > 120)
  assert.ok(states.every(s => s.fill === (s.playing && s.seconds < 4)))
  assert.ok(states.some(s => !s.fill && s.levels[0] > .01))
})

test("Replay, seek across moves, then live takeover overrides remaining moves", () => {
  const {send, render, last} = harness()
  send("replay", {moves: [{at: .5, mix: tick}, {at: 2, mix: full}, {at: 3, mix: glitch}]})
  render(48000)
  assert.deepEqual(last("applied"), {type: "applied", at: .5, mix: tick, replay: true, request: undefined})
  send("seek", {seconds: 2.3})
  assert.equal(last("applied").mix, full)
  send("seek", {seconds: 0})
  assert.deepEqual(last("applied").mix, mix([], "Manual", [.68,.52,.55,.5]))
  send("mix", {mix: combo, quantize: 1, request: 7})
  render(4 * 48000)
  assert.deepEqual(last("applied"), {type: "applied", at: .5, mix: combo, replay: false, request: 7})
})

test("Tempo correction reschedules the latest edit and never mutates the recording", () => {
  const rate = 48000, pcm = tone(rate, 3)
  const original = pcm.slice()
  const {send, render, last} = harness({rate, channels: [pcm]})
  send("play")
  render(12000)
  send("mix", {mix: tick, quantize: 1})
  assert.equal(last("queued").at, .5)
  send("mix", {mix: full, quantize: 1, request: 13})
  for (const bpm of [60, 120, 240]) {
    send("grid", {grid: {bpm, offset: .125, confidence: 1}})
    assert.equal(last("queued").at, .125 + 60 / bpm)
  }
  render(rate)
  assert.deepEqual(last("applied"), {type: "applied", at: .375, mix: full, replay: false, request: 13})
  assert.deepEqual(pcm, original)
})

test("Auto drum variation is confined to strong phrase endings", () => {
  const rate = 48000, channels = [new Float32Array(rate * 9)]
  const drums = mix(["break"], "Club")
  function phrase(level) {
    const {render, send} = harness({channels, rate, initial: drums, analysis: {rms: 0, energy: Array(9).fill(level)}})
    send("play")
    return render(9 * rate)[0]
  }
  const loud = phrase(.95), quiet = phrase(.25)
  // Compare bars three and four after gain matching has settled.
  assert.ok(Math.abs(rms(loud.slice(rate * 4, rate * 5.5)) - rms(loud.slice(rate * 6, rate * 7.5))) < 1e-5)
  assert.ok(rms(loud.slice(rate * 7.5, rate * 8)) > rms(loud.slice(rate * 5.5, rate * 6)))
  assert.ok(Math.abs(rms(quiet.slice(rate * 5.5, rate * 6)) - rms(quiet.slice(rate * 7.5, rate * 8))) < 1e-5)
})

test("Wet ceiling, A/B level match, dry recovery and transport discontinuity limits", () => {
  const rate = 48000, loud = tone(rate, 4, .999, 55)
  const {render, send} = harness({channels: [loud], initial: full, analysis: {rms: .707}})
  send("play")
  const wet = render(2 * rate)[0]
  assert.ok(peak(wet) < .97)
  assert.ok(Math.abs(20 * Math.log10(rms(wet) / rms(loud))) < 1)
  send("dry", {dry: true})
  const dry = render(rate)[0]
  assert.deepEqual(dry.slice(480), loud.slice(2 * rate + 480, 3 * rate))
  send("seek", {seconds: 1.234})
  const seek = render(rate)[0]
  assert.equal(seek[0], dry.at(-1))
  assert.ok(peak(seek.map((s,i) => i ? s - seek[i - 1] : 0)) < .02)
})

test("Full four-slot render stays faster than real time", t => {
  const rate = 48000, seconds = 10
  const {render, send} = harness({initial: full, channels: [tone(rate, seconds)]})
  send("play")
  const start = performance.now()
  render(seconds * rate)
  const elapsed = performance.now() - start
  t.diagnostic(seconds + "s stereo worklet took " + elapsed.toFixed(1) + "ms including Node harness")
  assert.ok(elapsed < seconds * 1000)
})

if (process.env.REMIX_RENDER) test("Render original demo for listening", t => {
  const rate = 48000
  let demo
  const self = {postMessage: result => {demo = result}}
  compileFunction(source("remix-analysis.js"), ["self"])(self)
  self.onmessage({data: {type: "demo", rate}})
  const {render, send} = harness({rate, ...demo, demo: true})
  const chunks = []
  const play = seconds => chunks.push(render(Math.round(seconds * rate)))
  send("play")
  play(1.7)
  send("mix", {mix: tick, quantize: 1})
  play(4)
  send("mix", {mix: full, quantize: 4})
  play(6)
  send("mix", {mix: combo, quantize: 4})
  play(6)
  send("seek", {seconds: 24})
  send("mix", {mix: glitch, quantize: 1})
  play(4)
  send("dry", {dry: true})
  play(2)
  send("dry", {dry: false})
  play(2)
  const n = chunks.reduce((s, [l]) => s + l.length, 0)
  const wav = Buffer.alloc(44 + n * 4)
  wav.write("RIFF")
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write("WAVEfmt ", 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 4, 28)
  wav.writeUInt16LE(4, 32)
  wav.writeUInt16LE(16, 34)
  wav.write("data", 36)
  wav.writeUInt32LE(n * 4, 40)
  let pos = 44
  for (const [l, r] of chunks) {
    t.diagnostic("Left peak " + peak(l).toFixed(3) + ", RMS " + rms(l).toFixed(3))
    for (let i = 0; i < l.length; i++) {
      wav.writeInt16LE(Math.round(l[i] * 32767), pos)
      wav.writeInt16LE(Math.round(r[i] * 32767), pos + 2)
      pos += 4
    }
  }
  writeFileSync(process.env.REMIX_RENDER, wav, {flag: "wx"})
})
