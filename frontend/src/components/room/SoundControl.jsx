import { useEffect, useState } from 'react';
import { Fader, Knob, VU } from '../desk';
import { Icon } from '../ui';
import { phoneColor } from '../../hooks/useRoom';
import { canCapture, captureStatus, startCapture, startSending, stopCapture, stopSending } from '../../services/capture';
import { mixGain, mixStereo } from '../../services/mixer';
import { wakeMonitor } from '../../services/monitor';
import * as spotify from '../../services/spotify';

const SOURCES = [{ id: 'stream', label: 'Tab' }, { id: 'upload', label: 'File' }, { id: 'clicks', label: 'Clicks' }];
const NEXT_SIDE = { auto: 'left', left: 'right', right: 'both', both: 'auto', custom: 'auto' };
const SIDE_TEXT = { auto: 'Auto', left: 'L', right: 'R', both: 'L+R', custom: 'Cust' };

// The desk across the bottom of the console. Resting: a meter bridge. Pointed at: faders rise.
export default function SoundControl({ room, phones, mix, mixer, host, hostToken, onFocus }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dragging, setDragging] = useState(false);
  const open = hover || pinned || dragging;
  useEffect(() => onFocus(open), [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className={`dock ${open ? 'is-open' : ''}`} aria-label="Mixer"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onPointerDown={() => { wakeMonitor(); setDragging(true); }}
      onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}>
      <button className="dock__pin" aria-pressed={pinned} onClick={() => setPinned(!pinned)} aria-label="Keep the mixer open">
        <span /><span /><span />
      </button>
      <div className="dock__plate">
        <Transport room={room} online={phones.filter((p) => p.online).length} mixer={mixer} host={host} hostToken={hostToken} />
        <div className="dock__strips">
          {phones.length === 0 && <div className="dock__empty"><span className="tag">Channels appear as phones join</span></div>}
          {phones.map((p, i) => <Strip key={p.id} p={p} i={i} room={room} mix={mix} mixer={mixer} host={host} />)}
        </div>
        <Master mix={mix} mixer={mixer} />
      </div>
    </section>
  );
}

function Strip({ p, i, room, mix, mixer, host }) {
  const path = `/devices/${p.id}`;
  const { left, right } = mixStereo(p, mix);
  const g = p.online ? mixGain(p, room.devices, mix) : 0;
  const ink = phoneColor(p);
  const side = p.channel === 'auto' ? (p.pan != null ? 'Map' : 'Auto') : SIDE_TEXT[p.channel];
  return (
    <div className={`strip ${p.online ? '' : 'is-off'}`} style={{ '--i': i, '--ink': ink, '--sl': left, '--sr': right, '--g': g }}>
      <div className="strip__name" title={p.name}><i />{p.name}{p.placed && <b title="On the map">●</b>}</div>
      <div className="strip__rise">
        <button className="strip__side" title="Which side it plays" onClick={() => mixer.change(path, { channel: NEXT_SIDE[p.channel] })}>{side}</button>
        <Knob label="Delay" text={`${p.delayMs} ms`} min={-150} max={150} step={1} reset={0} ink={ink} size={34}
          value={p.delayMs} onChange={(v) => mixer.change(path, { delayMs: v })} />
      </div>
      <div className="strip__zone">
        <VU />
        <Fader label={`${p.name} volume`} value={p.volume} min={0} max={1.5} step={0.01} ink={ink}
          disabled={p.muted} onChange={(v) => mixer.change(path, { volume: v })} />
      </div>
      {room.playback?.track === 'stream' && p.online && p.bufferS != null && (
        <span className="strip__health" title={`${p.bufferS.toFixed(1)} s of music in hand · ${p.late || 0} late chunks`}>
          <span className={`led ${p.bufferS < 1 ? 'led--live' : p.bufferS < 2.5 ? '' : 'led--on'}`} />{p.bufferS.toFixed(1)}s
        </span>
      )}
      <div className="strip__rise strip__buttons">
        <button className={`key ${p.muted ? 'key--on key--red' : ''}`} aria-pressed={p.muted} onClick={() => mixer.change(path, { muted: !p.muted })} title="Mute">M</button>
        <button className={`key ${p.solo ? 'key--on key--yellow' : ''}`} aria-pressed={p.solo} onClick={() => mixer.change(path, { solo: !p.solo })} title="Solo">S</button>
        <button className="key" onClick={mixer.attempt(() => host(`${path}/identify`))} title="Beep and flash this phone" aria-label={`Find ${p.name}`}>◎</button>
      </div>
    </div>
  );
}

function Master({ mix, mixer }) {
  const set = (body) => mixer.change('/mix', body);
  return (
    <div className="master">
      <div className="master__meters">
        <VU sl={1} sr={0} g={1} />
        <VU sl={0} sr={1} g={1} />
        <Fader label="Master volume" value={mix.master} min={0} max={3} step={0.01} ink="var(--cream)" onChange={(v) => set({ master: v })} />
      </div>
      <div className="master__side">
        <div className="master__read"><span className="tag">Master</span><b>{Math.round(mix.master * 100)}</b></div>
        <div className="master__mini"><VU horizontal sl={1} sr={0} g={1} /><VU horizontal sl={0} sr={1} g={1} /></div>
        <div className="strip__rise master__knobs">
          <Knob label="Bass" text={`${mix.bassDb > 0 ? '+' : ''}${mix.bassDb} dB`} min={-12} max={12} step={1} ink="var(--aqua)" value={mix.bassDb} onChange={(v) => set({ bassDb: v })} />
          <Knob label="Treble" text={`${mix.trebleDb > 0 ? '+' : ''}${mix.trebleDb} dB`} min={-12} max={12} step={1} ink="var(--yellow)" value={mix.trebleDb} onChange={(v) => set({ trebleDb: v })} />
          <Knob label="Width" text={`${Math.round(mix.width * 100)}%`} min={0} max={2} step={0.05} reset={1} ink="var(--pink)" value={mix.width} onChange={(v) => set({ width: v })} />
          <Knob label="Balance" text={mix.balance === 0 ? 'C' : `${Math.round(Math.abs(mix.balance) * 100)} ${mix.balance < 0 ? 'L' : 'R'}`} min={-1} max={1} step={0.05} ink="var(--orange)" value={mix.balance} onChange={(v) => set({ balance: v })} />
        </div>
        <button className={`key key--wide strip__rise ${mix.limiter ? 'key--on key--green' : ''}`} aria-pressed={mix.limiter} onClick={() => set({ limiter: !mix.limiter })}>Limiter</button>
      </div>
    </div>
  );
}

function Transport({ room, online, mixer, host, hostToken }) {
  const [source, setSource] = useState('stream');
  const [builtIn, setBuiltIn] = useState(false);
  const [silenceHere, setSilenceHere] = useState(true);
  const [clientId, setClientId] = useState(spotify.getClientId());
  const [link, setLink] = useState('');
  const [cap, setCap] = useState(captureStatus());
  const [sp, setSp] = useState(spotify.spotifyStatus());

  useEffect(() => {
    spotify.startPlayer();
    // Re-render only when something shown changed.
    const sig = (c) => `${c.on}|${c.sending}|${c.silentS > 4}|${Math.floor(c.sentS)}|${c.failed}|${c.resyncs}|${Math.round(c.lagMs / 10)}`;
    const t = setInterval(() => {
      const c = captureStatus(), s = spotify.spotifyStatus();
      setCap((old) => (sig(old) === sig(c) ? old : c));
      setSp((old) => (JSON.stringify(old) === JSON.stringify(s) ? old : s));
    }, 300);
    return () => clearInterval(t);
  }, []);

  const playing = room.playback;
  const play = mixer.attempt(async () => {
    wakeMonitor();
    if (source !== 'stream') return host('/play', { body: { track: source } });
    if (!captureStatus().on) throw new Error('Share a tab first');
    // 4.5 s of audio in hand on every phone: room for a slow network (the tunnel) without gaps.
    const playback = await host('/play', { body: { track: 'stream', sampleRate: captureStatus().sampleRate, leadMs: 4500 } });
    startSending(room.code, hostToken, playback);
  });
  const stop = mixer.attempt(async () => { stopSending(); await host('/stop'); });
  const upload = (file) => mixer.attempt(() =>
    host(`/track?name=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } }))();

  const title = !playing ? (source === 'upload' && room.track) || 'Nothing playing'
    : playing.track === 'upload' ? room.track
    : playing.track === 'stream' && sp.track ? sp.track.name : playing.track === 'stream' ? 'Live tab' : 'Sync clicks';
  const lost = playing?.track === 'stream' && (!cap.on || !cap.sending); // the tab stopped sharing mid-song
  const sub = lost ? 'Sharing stopped' : playing ? (playing.track === 'stream' && sp.track ? sp.track.artist : `${online} ${online === 1 ? 'phone' : 'phones'}`)
    : source === 'stream' ? (cap.on ? 'Tab ready' : 'Share a tab') : source === 'upload' ? (room.track ? 'Ready' : 'Pick a file') : 'Ready';
  const ready = source === 'stream' ? cap.on : source === 'upload' ? !!room.track : true;

  return (
    <div className="transport">
      <div className="transport__now">
        <button className={`play ${playing ? 'is-playing' : ''}`} aria-label={playing ? 'Stop' : 'Play on the phones'} disabled={!playing && (!ready || !online)} onClick={playing ? stop : play}>
          {playing ? Icon.stop : Icon.play}
        </button>
        <div style={{ minWidth: 0 }}>
          <div className="now__title">{title}{room.calibration?.status === 'listening' && playing && <span className="stamp stamp--warn" style={{ marginLeft: 8, verticalAlign: 'middle' }}>Ducked</span>}</div>
          <div className={`now__sub ${lost ? 'error' : ''}`}>{sub}</div>
        </div>
        {lost && <button className="btn btn--sm btn--ink pink" onClick={mixer.attempt(async () => { stopSending(); await host('/stop'); })}>Reset</button>}
      </div>
      <div className="chips" role="group" aria-label="Music from">
        {SOURCES.map((s) => <button key={s.id} aria-pressed={source === s.id} disabled={!!playing && source !== s.id} onClick={() => setSource(s.id)}>{s.label}</button>)}
      </div>
      <div className="strip__rise transport__more">
        {source === 'stream' && <>
          <div className="row-tight">
            {!builtIn && <a className="btn btn--sm btn--flat" href="https://open.spotify.com" target="_blank" rel="noreferrer">Spotify ↗</a>}
            {cap.on ? <button className="btn btn--sm" onClick={stopCapture}>Stop sharing</button>
              : <button className="btn btn--sm btn--ink pink" disabled={!canCapture()} onClick={mixer.attempt(() => startCapture({ thisTab: builtIn, silenceHere }))}>Share a tab</button>}
            <label className="check" title="Don't play it on this computer"><input type="checkbox" checked={silenceHere} disabled={cap.on} onChange={(e) => setSilenceHere(e.target.checked)} /> Mute here</label>
          </div>
          {!canCapture() && <span className="error" style={{ fontSize: 13 }}>Needs Chrome or Edge.</span>}
          {cap.on && cap.silentS > 4 && <span className="error" style={{ fontSize: 13 }}>That tab is silent</span>}
          <label className="check"><input type="checkbox" checked={builtIn} disabled={cap.on} onChange={(e) => setBuiltIn(e.target.checked)} /> Spotify in this tab</label>
          {builtIn && (!sp.loggedIn ? (
            <div className="row-tight">
              <input className="input input--sm" placeholder="Client ID" aria-label="Spotify Client ID" value={clientId} onChange={(e) => setClientId(e.target.value.trim())} />
              <button className="btn btn--sm" disabled={!clientId} onClick={() => spotify.login(clientId, room.code)}>Log in</button>
            </div>
          ) : (
            <div className="row-tight">
              <input className="input input--sm" placeholder="Song or playlist link" aria-label="Spotify link" value={link} onChange={(e) => setLink(e.target.value.trim())} />
              <button className="btn btn--sm" disabled={!sp.ready || !link} onClick={mixer.attempt(() => spotify.playLink(link))}>Load</button>
              {sp.ready && <button className="btn btn--sm btn--flat btn--icon" aria-label="Next song" onClick={spotify.nextTrack}>{Icon.next}</button>}
            </div>
          ))}
          {builtIn && sp.error && <span className="error" style={{ fontSize: 13 }}>{sp.status}</span>}
        </>}
        {source === 'upload' && (
          <label className="btn btn--sm btn--ink pink" style={{ alignSelf: 'flex-start' }}>
            {room.track ? 'Change file' : 'Choose file'}
            <input type="file" accept="audio/*" className="sr-only" onChange={(e) => e.target.files[0] && upload(e.target.files[0])} />
          </label>
        )}
        {source === 'clicks' && <span className="dim" style={{ fontSize: 14 }}>One sharp click = in sync.</span>}
        {playing?.track === 'stream' && (
          <span className="tag" title="Seconds of music the phones have in hand · how far the shared tab runs behind the clock · times it jumped back into step">
            <span className={`led ${playing.leadS == null || playing.leadS < 1 ? 'led--live' : playing.leadS < 2.5 ? '' : 'led--on'}`} />
            buffer {playing.leadS == null ? '–' : playing.leadS.toFixed(1)} s · lag {Math.round(cap.lagMs)} ms{cap.resyncs ? ` · resynced ${cap.resyncs}×` : ''}
          </span>
        )}
        {mixer.message && <span className="error" role="alert" style={{ fontSize: 13 }}>{mixer.message}</span>}
      </div>
    </div>
  );
}
