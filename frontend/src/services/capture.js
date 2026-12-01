// Host: capture a browser tab's audio and send it to the phones in 0.2 s chunks.
// Ported from phone-ranging frontend/surround.html. Desktop Chrome or Edge only.
// One capture for the whole app, so moving between the host's pages does not stop the music.
import { API_URL } from './api';

const CHUNK_S = 0.2;
const TAP = `
  class Tap extends AudioWorkletProcessor {
    constructor() { super(); this.n = 0; this.start = 0; this.L = new Float32Array(1024); this.R = new Float32Array(1024); }
    process(inputs) {
      const input = inputs[0];
      if (!input || !input[0]) return true;              // no audio yet: the frame numbers will show the gap
      if (this.n === 0) this.start = currentFrame;
      this.L.set(input[0], this.n);
      this.R.set(input[1] || input[0], this.n);          // mono goes to both channels
      this.n += input[0].length;
      if (this.n >= 1024) { this.port.postMessage({ frame: this.start, l: this.L.slice(0, this.n), r: this.R.slice(0, this.n) }); this.n = 0; }
      return true;
    }
  }
  registerProcessor('tap', Tap);`;

const cap = { ctx: null, media: null, levelDb: -Infinity, silentSince: null, sending: null, sentS: 0, failed: 0 };

export const canCapture = () => !!navigator.mediaDevices?.getDisplayMedia;

// What the host page shows. silentS: how long the captured tab has been silent.
export const captureStatus = () => ({
  on: !!cap.ctx,
  sampleRate: cap.ctx?.sampleRate,
  levelDb: cap.levelDb,
  silentS: cap.silentSince ? (performance.now() - cap.silentSince) / 1000 : 0,
  sending: !!cap.sending,
  sentS: cap.sentS,
  failed: cap.failed,
  lagMs: cap.lagMs || 0,      // how far the capture runs behind the real clock (smoothed)
  resyncs: cap.resyncs || 0,  // times it slipped too far and jumped back into step
});

// thisTab: capture this page (for the built-in Spotify player); otherwise the host picks another tab.
// Call inside a click. The browser asks the host which tab to share.
export async function startCapture({ thisTab, silenceHere }) {
  stopCapture();
  const media = await navigator.mediaDevices.getDisplayMedia({
    video: true, // Chrome only shares a tab together with its video; we ignore it
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: silenceHere },
    preferCurrentTab: thisTab, selfBrowserSurface: thisTab ? 'include' : 'exclude',
    surfaceSwitching: 'exclude', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude',
  });
  const track = media.getAudioTracks()[0];
  if (!track) {
    media.getTracks().forEach((t) => t.stop());
    throw new Error('No audio was shared. Pick a browser tab and keep "Also share tab audio" on.');
  }
  media.getVideoTracks().forEach((t) => { t.enabled = false; });
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: 'application/javascript' })));
  const tap = new AudioWorkletNode(ctx, 'tap', { channelCount: 2, channelCountMode: 'explicit' });
  tap.port.onmessage = (event) => onFrames(event.data);
  // A node only runs if it leads to the speakers, so end in a gain of 0.
  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  const mute = new GainNode(ctx, { gain: 0 });
  source.connect(tap).connect(mute).connect(ctx.destination);
  // The host's meters: delayed while sending, so they move when the phones actually play it.
  const delay = new DelayNode(ctx, { maxDelayTime: 6 });
  const split = ctx.createChannelSplitter(2);
  const left = new AnalyserNode(ctx, { fftSize: 1024 }), right = new AnalyserNode(ctx, { fftSize: 1024 });
  source.connect(delay).connect(split);
  split.connect(left, 0).connect(mute);
  split.connect(right, 1).connect(mute);
  await ctx.resume();
  track.addEventListener('ended', stopCapture); // the host pressed the browser's "Stop sharing"
  Object.assign(cap, { ctx, media, meter: { delay, left, right }, levelDb: -Infinity, silentSince: performance.now(), sentS: 0, failed: 0 });
}

export function stopCapture() {
  cap.media?.getTracks().forEach((t) => t.stop());
  cap.ctx?.close();
  Object.assign(cap, { ctx: null, media: null, meter: null, sending: null, levelDb: -Infinity });
}

// { left, right } analysers on the shared tab, or null.
export const captureMeter = () => cap.meter;

// Sample 0 of the stream is the first frame captured from now on; it plays at playback.startAt.
// Sample n plays at startAt + n / rate, so the sample count must keep pace with the real clock.
// A captured tab can stall or run slow (a busy page, a suppressed tab, a sleeping device); then
// every later sample arrives later than its slot, the phones' buffer drains and the music crackles,
// then stops. So the count is checked against the clock and jumps back into step when it slips:
// one short dropout instead of a slow death.
const RESYNC_S = 0.5;
export function startSending(code, hostToken, playback) {
  cap.sending = { url: `${API_URL}/api/rooms/${code}/stream/${playback.id}`, hostToken, first: null, pending: [], frames: 0,
    t0: performance.now(), shift: 0 };
  cap.sentS = cap.failed = cap.resyncs = 0;
  cap.lagMs = 0;
  cap.meter?.delay.delayTime.setValueAtTime(Math.min(5.5, Math.max(0, (playback.startAt - Date.now()) / 1000)), cap.ctx.currentTime);
}
export function stopSending() {
  cap.sending = null;
  cap.meter?.delay.delayTime.setValueAtTime(0, cap.ctx.currentTime);
}

function onFrames({ frame, l, r }) {
  let sum = 0;
  for (let k = 0; k < l.length; k++) sum += l[k] * l[k] + r[k] * r[k];
  const db = 10 * Math.log10(sum / (2 * l.length) + 1e-12);
  cap.levelDb = Number.isFinite(cap.levelDb) ? Math.max(db, cap.levelDb - 1.5) : db;
  if (db > -70) cap.silentSince = null; else cap.silentSince ??= performance.now();

  const send = cap.sending;
  if (!send) return;
  send.first ??= frame;
  const rate = cap.ctx.sampleRate;
  let index = frame - send.first + send.shift;
  // Where the stream should be by now, by the real clock, vs where the capture is.
  const behind = ((performance.now() - send.t0) / 1000) * rate - (index + l.length);
  cap.lagMs = cap.lagMs * 0.95 + (behind / rate) * 1000 * 0.05;
  if (Math.abs(behind) > RESYNC_S * rate) {
    if (send.pending.length) flush(send);
    send.shift += Math.round(behind);
    index += Math.round(behind);
    cap.resyncs += 1;
    cap.lagMs = 0;
  }
  const last = send.pending.at(-1);
  if (last && last.index + last.l.length !== index) flush(send); // dropped frames: new chunk, the gap plays as silence
  send.pending.push({ index, l, r });
  send.frames += l.length;
  if (send.frames >= CHUNK_S * rate) flush(send);
}

function flush(send) {
  const parts = send.pending, frames = send.frames, rate = cap.ctx.sampleRate;
  send.pending = [];
  send.frames = 0;
  const pcm = new Int16Array(frames * 2);
  const int16 = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  let o = 0;
  for (const { l, r } of parts) for (let k = 0; k < l.length; k++) { pcm[o++] = int16(l[k]); pcm[o++] = int16(r[k]); }
  fetch(`${send.url}/${parts[0].index}`, { method: 'POST', body: pcm.buffer, headers: { 'X-Host-Token': send.hostToken } })
    .then((response) => {
      if (response.status === 409 && cap.sending === send) cap.sending = null; // playback was stopped
      if (response.ok) cap.sentS += frames / rate; else cap.failed += 1;
    })
    .catch(() => { cap.failed += 1; });
}
