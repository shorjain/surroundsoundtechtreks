// The host's ears: what the phones are playing right now, as levels for the meters and the map.
// A shared tab is read straight from the capture (services/capture.js). A file or the test clicks
// are played here silently, on the same server-time schedule as the phones, and read the same way.
import { API_URL } from './api';
import { captureMeter } from './capture';
import { audioTimeAt, clickTrack, measureClock } from './sync';

let ctx = null, input = null, left = null, right = null;
let current = null; // { id, source }
let offsetMs = null;
const decoded = new Map(); // `${code}:${trackName}` -> AudioBuffer
const td = new Float32Array(1024);
const freq = new Uint8Array(512);

function ensure() {
  if (ctx) return;
  ctx = new AudioContext();
  input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
  const split = ctx.createChannelSplitter(2);
  const mute = new GainNode(ctx, { gain: 0 }); // silent: the host hears the room, not this
  left = new AnalyserNode(ctx, { fftSize: 1024 });
  right = new AnalyserNode(ctx, { fftSize: 1024 });
  input.connect(split);
  split.connect(left, 0).connect(mute);
  split.connect(right, 1).connect(mute);
  mute.connect(ctx.destination);
}

// Browsers start audio only after a click; call from any pointer event.
export function wakeMonitor() {
  ensure();
  if (ctx.state !== 'running') ctx.resume();
}

function stop() {
  try { current?.source?.stop(); } catch { /* not started */ }
  current = null;
}

// Follow the room's playback (call with every room state).
export async function followPlayback(playback, code, trackName) {
  if ((playback?.id ?? null) === (current?.id ?? null)) return;
  stop();
  if (!playback) return;
  ensure();
  const run = current = { id: playback.id, source: null };
  if (playback.track === 'stream') return;
  offsetMs ??= (await measureClock().catch(() => ({ offsetMs: 0 }))).offsetMs;
  let buffer;
  if (playback.track === 'clicks') buffer = clickTrack(ctx);
  else {
    const key = `${code}:${trackName}`;
    if (!decoded.has(key)) {
      const data = await (await fetch(`${API_URL}/api/rooms/${code}/track`)).arrayBuffer();
      decoded.set(key, await ctx.decodeAudioData(data));
    }
    buffer = decoded.get(key);
  }
  if (current !== run) return;
  const when = audioTimeAt(ctx, playback.startAt, offsetMs);
  const start = Math.max(when, ctx.currentTime + 0.02);
  if (start - when >= buffer.duration) return;
  run.source = new AudioBufferSourceNode(ctx, { buffer });
  run.source.connect(input);
  run.source.start(start, start - when);
}

const rms = (analyser) => {
  analyser.getFloatTimeDomainData(td);
  let s = 0;
  for (let i = 0; i < td.length; i++) s += td[i] * td[i];
  return Math.sqrt(s / td.length);
};
const toLevel = (x) => Math.max(0, Math.min(1, (20 * Math.log10(x + 1e-9) + 48) / 48)); // -48 dB..0 dB -> 0..1

/** { l, r, bass } in 0..1, right now. Bass is for beat detection. */
export function levels() {
  const tab = current?.id && !current.source ? captureMeter() : null; // a shared tab that's playing
  const a = tab || (current?.source && left ? { left, right } : captureMeter());
  if (!a) return { l: 0, r: 0, bass: 0 };
  a.left.getByteFrequencyData(freq);
  let bass = 0;
  for (let i = 1; i < 7; i++) bass += freq[i];
  return { l: toLevel(rms(a.left)), r: toLevel(rms(a.right)), bass: bass / (6 * 255) };
}
