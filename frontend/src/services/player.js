// The phone's audio: plays the host's playback at its server time, keeps only this phone's share
// of left/right, and follows the live mixer. Ported from phone-ranging frontend/index.html.
import { API_URL } from './api';
import { mixGain, mixStereo } from './mixer';
import { audioTimeAt, clickTrack } from './sync';

// Everything is delayed by this much (and started this much earlier), which leaves room for the
// host to nudge one phone's timing by +-150 ms while it plays.
const CHAIN_DELAY_S = 0.2;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Call inside a tap: browsers only allow sound after one.
export function createPlayer(code, { onIdentify = () => {} } = {}) {
  // iPhone: play even when the ring/silent switch is on silent.
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  const ctx = new AudioContext();
  ctx.resume();

  // source -> bus -> split -> (left gain + right gain) -> volume -> duck -> EQ -> delay -> limiter -> meter -> speaker
  const bus = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' }); // mono files fill both sides
  const split = ctx.createChannelSplitter(2);
  const gainL = new GainNode(ctx, { gain: 0 });
  const gainR = new GainNode(ctx, { gain: 0 });
  const volume = new GainNode(ctx, { gain: 0 });
  const duck = new GainNode(ctx, { gain: 1 }); // turned down while the phones beep for calibration
  const bass = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 250 });
  const treble = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 3500 });
  const delay = new DelayNode(ctx, { maxDelayTime: 1, delayTime: CHAIN_DELAY_S });
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -3, knee: 2, ratio: 20, attack: 0.002, release: 0.12 });
  const analyser = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0.75 }); // the guest screen's waves
  bus.connect(split);
  split.connect(gainL, 0).connect(volume);
  split.connect(gainR, 1).connect(volume);
  volume.connect(duck).connect(bass).connect(treble).connect(delay).connect(limiter).connect(analyser).connect(ctx.destination);

  let clock = { offsetMs: 0 };
  let current = null; // { id, stopped, nodes, playback, buffer?, when? }
  let identifySeen = null;
  let syncS = 0; // calibration's measured correction for this phone (seconds, negative = earlier)
  const stats = { bufferS: null, late: null };

  // Audio time at which a server moment must enter the chain to leave the speaker on time.
  const feedTimeAt = (serverMs) => audioTimeAt(ctx, serverMs, clock.offsetMs) - CHAIN_DELAY_S + syncS;

  // Set a parameter only when its target changes. Re-scheduling every update piles thousands of
  // events onto each parameter's timeline; some browsers slow down as it grows, until the audio
  // thread can't keep up (crackles, then silence).
  const applied = new Map();
  function setParam(param, value, tau) {
    if (applied.get(param) === value) return;
    applied.set(param, value);
    const t = ctx.currentTime;
    param.cancelScheduledValues(t);
    if (tau) param.setTargetAtTime(value, t, tau); else param.setValueAtTime(value, t);
  }

  function applyMix(me, devices, mix) {
    const { left, right } = mixStereo(me, mix);
    setParam(gainL.gain, left, 0.03);
    setParam(gainR.gain, right, 0.03);
    setParam(volume.gain, mixGain(me, devices, mix), 0.03);
    setParam(bass.gain, mix.bassDb, 0.05);
    setParam(treble.gain, mix.trebleDb, 0.05);
    setParam(delay.delayTime, CHAIN_DELAY_S + me.delayMs / 1000, 0.05);
    setParam(limiter.threshold, mix.limiter ? -3 : 0);
    setParam(limiter.ratio, mix.limiter ? 20 : 1);
  }

  // A file or the clicks are scheduled once, so anything that shifts this phone's timeline (the mic
  // opening for calibration, an interruption, a new clock reading, a new sync correction) would
  // leave it out of step until the next track. Check every update; re-lock if it's off by > 12 ms.
  function relock() {
    const run = current;
    if (!run?.buffer || run.stopped) return;
    const off = feedTimeAt(run.playback.startAt) - run.when;
    run.offs = [...(run.offs || []).slice(-2), off];
    const sorted = [...run.offs].sort((a, b) => a - b);
    if (run.offs.length === 3 && Math.abs(sorted[1]) > 0.012) {
      for (const node of run.nodes) { try { node.stop(); } catch { /* done */ } }
      run.nodes.clear();
      run.offs = [];
      scheduleBuffer(run);
    }
  }
  function scheduleBuffer(run) {
    const when = feedTimeAt(run.playback.startAt);
    const start = Math.max(when, ctx.currentTime + 0.02);
    run.when = when;
    if (start - when < run.buffer.duration) playBuffer(run.buffer, start, start - when, run);
  }

  function identify() {
    for (let k = 0; k < 3; k++) {
      const at = ctx.currentTime + k * 0.25;
      const beep = new OscillatorNode(ctx, { frequency: 1200 });
      const gain = new GainNode(ctx, { gain: 0 });
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.8, at + 0.01);
      gain.gain.setTargetAtTime(0, at + 0.12, 0.02);
      beep.connect(gain).connect(ctx.destination);
      beep.start(at);
      beep.stop(at + 0.25);
    }
    onIdentify();
  }

  function stopCurrent() {
    if (!current) return;
    current.stopped = true;
    for (const node of current.nodes) { try { node.stop(); } catch { /* not started or already done */ } }
    current = null;
    stats.bufferS = stats.late = null;
  }

  function playBuffer(buffer, when, skipS, run) {
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(bus);
    source.start(when, skipS);
    run.nodes.add(source);
    source.onended = () => { run.nodes.delete(source); source.disconnect(); };
  }

  async function follow(playback) {
    if ((playback?.id ?? null) === (current?.id ?? null)) return;
    stopCurrent();
    if (!playback) return;
    const run = current = { id: playback.id, stopped: false, nodes: new Set(), playback };
    if (playback.track === 'stream') return playStream(playback, run);
    const buffer = playback.track === 'clicks' ? clickTrack(ctx)
      : await ctx.decodeAudioData(await (await fetch(`${API_URL}/api/rooms/${code}/track`)).arrayBuffer());
    if (run.stopped) return;
    // On time, or if we are late, part-way through and still in step with the others.
    run.buffer = buffer;
    scheduleBuffer(run);
  }

  // Live stream: sample n plays at startAt + n / sampleRate on every phone. Chunks are placed by
  // sample number on one timeline, so there is no per-chunk timing jitter.
  async function playStream(playback, run) {
    const rate = playback.sampleRate;
    let base = feedTimeAt(playback.startAt); // audio time of sample 0
    let next = Math.max(0, Math.floor((ctx.currentTime + 0.1 - base) * rate)); // first sample still worth fetching
    let lastCheck = ctx.currentTime;
    let drift = [];
    stats.late = 0;
    while (!run.stopped) {
      let data;
      try {
        const response = await fetch(`${API_URL}/api/rooms/${code}/stream/${playback.id}/from/${next}`, { cache: 'no-store' });
        if (response.status === 404) return; // the host stopped it
        if (!response.ok) throw new Error(response.statusText);
        data = await response.arrayBuffer();
      } catch { await sleep(300); continue; }
      if (run.stopped) return;

      // Records: [uint32 index][uint32 frames][int16 x frames x 2]
      const view = new DataView(data);
      for (let p = 0; p + 8 <= data.byteLength;) {
        const index = view.getUint32(p, true), frames = view.getUint32(p + 4, true);
        const pcm = new Int16Array(data.slice(p + 8, p + 8 + frames * 4));
        p += 8 + frames * 4;
        if (index + frames <= next) continue;
        let from = Math.max(index, next);
        next = index + frames;
        // Late: keep the part that is still on time, so a slow network makes a short gap, not a hole.
        const lateBy = ctx.currentTime + 0.02 - (base + from / rate);
        if (lateBy > 0) { stats.late += 1; from += Math.ceil(lateBy * rate); }
        if (from >= next) continue;
        const at = base + from / rate;
        const buffer = ctx.createBuffer(2, next - from, rate);
        for (let c = 0; c < 2; c++) {
          const out = buffer.getChannelData(c);
          for (let k = 0; k < out.length; k++) out[k] = pcm[(k + from - index) * 2 + c] / 32768;
        }
        playBuffer(buffer, at, 0, run);
      }

      // Phone audio clocks drift. Average ~4 s of readings (one reading jitters by a few ms) and
      // nudge the timeline at most 5 ms at a time, so corrections can't be heard. A big jump (the
      // phone paused its audio, or a new clock reading) resyncs at once instead of going silent.
      if (ctx.currentTime - lastCheck > 0.5) {
        lastCheck = ctx.currentTime;
        const off = feedTimeAt(playback.startAt) - base;
        if (Math.abs(off) > 0.08) { base += off; drift = []; } else drift.push(off);
        if (drift.length >= 4) {
          // ~2 s of readings. A real shift (> 12 ms: the mic opened, a sync correction) is fixed
          // in one step; the slow drift of a phone's clock is nudged in 5 ms steps you can't hear.
          const mean = [...drift].sort((a, b) => a - b)[2];
          drift = [];
          if (Math.abs(mean) > 0.012) base += mean;
          else if (Math.abs(mean) > 0.002) base += Math.sign(mean) * Math.min(Math.abs(mean), 0.005);
        }
      }
      stats.bufferS = base + next / rate - ctx.currentTime;
      await sleep(150);
    }
  }

  return {
    ctx,
    stats,
    analyser,
    // 1 = normal; calibration plays the music at 0.3 so the beeps stand out.
    duck: (level) => duck.gain.setTargetAtTime(level, ctx.currentTime, 0.15),
    setClock: (value) => { clock = value; },
    // 'running' when sound can come out. Phones suspend audio on calls, alarms or the mic.
    state: () => ctx.state,
    // Call with every room state the server sends.
    update(state, deviceId) {
      if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
      const me = state.devices.find((d) => d.id === deviceId);
      if (!me) return null;
      syncS = (me.syncMs || 0) / 1000;
      applyMix(me, state.devices, state.mix);
      if (identifySeen !== null && me.identify > identifySeen) identify();
      identifySeen = me.identify; // the first reading only sets the mark, so old requests don't replay
      follow(state.playback).catch((error) => console.error('playback failed', error));
      relock();
      return me;
    },
    close() { stopCurrent(); ctx.close(); },
  };
}
