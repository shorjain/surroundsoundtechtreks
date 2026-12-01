// Phone side of calibration: turn the music down, record, beep in my slot, upload the recording.
// The server's beep finder (backend/app/services/beeps.py, a trained model) finds every beep in it
// and turns everyone's timings into the map. Only these few seconds of audio are ever sent.
import { API_URL, api } from './api';
import { makeChirp } from './ranging/chirp.js';
import { audioTimeAt } from './sync';

const RECORDER = `
  class CalRecorder extends AudioWorkletProcessor {
    process(inputs) {
      const ch = inputs[0] && inputs[0][0];
      if (ch) this.port.postMessage({ frame: currentFrame, samples: ch.slice(0) });
      return true;
    }
  }
  registerProcessor('cal-recorder', CalRecorder);`;
const ready = new WeakSet();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Voice-call processing would cancel or smear the beeps.
const RAW_MIC = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
const DUCK = 0.3;

// The browser's remembered answer: 'granted' | 'denied' | 'prompt' | null (can't tell).
export async function micPermission() {
  try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return null; }
}

/**
 * Where the mic stands: { state: 'ok' | 'off' | 'blocked' | 'insecure', error? }.
 * ask=false only reads the remembered answer, never prompts (safe to call any time).
 * ask=true prompts; call it only from a tap. Prompting without one gets the site's prompt
 * auto-blocked in Chrome, and opening the mic switches the phone's audio into call mode.
 */
export async function checkMic({ ask = false } = {}) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return { state: 'insecure' };
  const known = await micPermission();
  if (known === 'granted') return { state: 'ok' };
  if (!ask) return { state: known === 'denied' ? 'blocked' : 'off' };
  // iPhone: a page whose audio session is 'playback' may not record, so switch for the request.
  const session = navigator.audioSession;
  const before = session?.type;
  if (session) session.type = 'play-and-record';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: RAW_MIC });
    stream.getTracks().forEach((t) => t.stop());
    return { state: 'ok' };
  } catch (e) {
    return { state: e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'blocked' : 'off', error: e.name };
  } finally {
    if (session && before) session.type = before;
  }
}

/**
 * Take part in one round. onPhase(name, secondsLeft): 'countdown' | 'listening' | 'thinking'.
 * Resolves to { ok, error? } once the server has looked at the recording.
 */
export async function takePart({ player, code, cal, me, offsetMs, onPhase = () => {} }) {
  const ctx = player.ctx;
  const failed = (error) => api(`/rooms/${code}/calibration/${cal.id}/report/${me}`,
    { method: 'POST', body: { ok: false, error: String(error).slice(0, 200), gaps: {} } }).catch(() => {}).then(() => ({ ok: false, error }));
  let stream = null;
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; // iPhone: keep the loudspeaker on
    stream = await navigator.mediaDevices.getUserMedia({ audio: RAW_MIC });
    await ctx.resume();
    if (!ready.has(ctx)) {
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([RECORDER], { type: 'application/javascript' })));
      ready.add(ctx);
    }
    player.duck(DUCK);

    // (1) Keep every mic block from now on.
    const chunks = [];
    let recording = true;
    const mic = ctx.createMediaStreamSource(stream);
    const recorder = new AudioWorkletNode(ctx, 'cal-recorder');
    recorder.port.onmessage = (e) => { if (recording) chunks.push(e.data); };
    const silent = new GainNode(ctx, { gain: 0 }); // a node only runs if it leads to the speaker
    mic.connect(recorder).connect(silent).connect(ctx.destination);

    // (2) Beep in my slot, on the audio clock.
    const beepAtServer = cal.startAt + (cal.leadInS + cal.slots[me] * cal.slotSeconds) * 1000;
    const playAt = audioTimeAt(ctx, beepAtServer, offsetMs);
    if (playAt < ctx.currentTime + 0.05) throw new Error('Joined too late');
    const chirp = makeChirp({ ...cal.chirp, sampleRate: ctx.sampleRate });
    const buffer = ctx.createBuffer(1, chirp.length, ctx.sampleRate);
    buffer.copyToChannel(Float32Array.from(chirp), 0);
    const beep = new AudioBufferSourceNode(ctx, { buffer });
    beep.connect(ctx.destination);
    beep.start(playAt);

    // (3) Count down, then listen until every slot has passed.
    const startLocal = cal.startAt - offsetMs;
    const endLocal = startLocal + cal.recordSeconds * 1000;
    while (Date.now() < endLocal + 150) {
      const left = Math.ceil((startLocal - Date.now()) / 1000);
      onPhase(left > 0 ? 'countdown' : 'listening', left);
      await sleep(100);
    }
    recording = false;
    mic.disconnect();
    recorder.disconnect();
    player.duck(1);
    onPhase('thinking');

    // (4) One int16 recording, and where my own beep should be in it.
    const total = chunks.reduce((n, c) => n + c.samples.length, 0);
    if (!total) throw new Error('Mic gave no sound');
    const pcm = new Int16Array(total);
    let at = 0;
    for (const c of chunks) for (const v of c.samples) pcm[at++] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    const expected = Math.round(playAt * ctx.sampleRate) - chunks[0].frame;
    const query = new URLSearchParams({ sampleRate: ctx.sampleRate, expectedOwnIndex: expected });
    const response = await fetch(`${API_URL}/api/rooms/${code}/calibration/${cal.id}/audio/${me}?${query}`, { method: 'POST', body: pcm.buffer });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || response.statusText);
    return result;
  } catch (e) {
    player.duck(1);
    return failed(e.message || e);
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  }
}
