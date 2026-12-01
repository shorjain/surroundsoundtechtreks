import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MiniMap, Readout, Waves } from '../components/GuestPanels';
import { formatCode, phoneColor, phoneTilt } from '../hooks/useRoom';
import { api } from '../services/api';
import { checkMic, takePart } from '../services/calibrate';
import { channelLabel, mixGain } from '../services/mixer';
import { createPlayer } from '../services/player';
import { tunnelUrl, useHttpsUpgrade } from '../services/publicUrl';
import { measureClock } from '../services/sync';

const SIDE = { L: 'Left', R: 'Right', 'L + R': 'Both' };
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const UNBLOCK = IOS ? 'aA › Website Settings › Microphone › Allow' : '🔒 by the address › Permissions › Microphone';
const micIcon = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>;

// Phone, step 2: nickname. Then one full screen: the music, the room, and calibration on top.
export default function Join() {
  const navigate = useNavigate();
  const query = new URLSearchParams(location.search);
  const code = query.get('code') || '';
  const [name, setName] = useState(query.get('name') || '');
  const [error, setError] = useState('');
  const [joined, setJoined] = useState(false);
  const [room, setRoom] = useState(null);
  const [mic, setMic] = useState(null); // ok | off | blocked | insecure
  const [micNote, setMicNote] = useState('');
  const [stuck, setStuck] = useState(false); // the phone stopped our audio
  const [phase, setPhase] = useState(null); // countdown | listening | thinking | placed | missed
  const [count, setCount] = useState(0);
  const [flash, setFlash] = useState(0);
  const phone = useRef({}); // { player, id, clock, mic, calSeen, quiet }

  useHttpsUpgrade(!joined);
  useEffect(() => { if (!/^\d{6}$/.test(code)) navigate('/', { replace: true }); }, [code, navigate]);
  const micIs = ({ state, error: why }) => {
    phone.current.mic = state;
    setMic(state);
    setMicNote(state === 'blocked' ? UNBLOCK : why ? `mic: ${why}` : '');
  };
  const newPlayer = () => createPlayer(code, { onIdentify: () => setFlash((n) => n + 1) });

  async function start(event) {
    event.preventDefault();
    setError('');
    const p = phone.current;
    try {
      // Made inside the tap, so the browser allows sound (and asks for the mic).
      p.player ??= newPlayer();
      micIs(await checkMic({ ask: true }));
      const key = `device:${code}`; // a reloaded page keeps its place in the room
      p.id = (await api(`/rooms/${code}/devices`, { method: 'POST', body: { name: name.trim(), id: sessionStorage.getItem(key) } })).id;
      sessionStorage.setItem(key, p.id);
      p.clock = await measureClock();
      p.player.setClock(p.clock);
      navigator.wakeLock?.request('screen').catch(() => {});
      setJoined(true);
    } catch (e) {
      p.player?.close();
      p.player = null;
      setError(e.message);
    }
  }

  // The mic button stays up until the mic is on. Tapping it asks (a prompt needs a tap: asking on
  // a timer gets the prompt auto-blocked). Allowing it in the browser's settings is noticed too.
  async function askMic() {
    if (mic === 'insecure') {
      const https = await tunnelUrl();
      if (https) location.href = `${https}/join?${new URLSearchParams({ code, name })}`;
      else setMicNote('Open the https link from the host');
      return;
    }
    micIs(await checkMic({ ask: true }));
  }
  useEffect(() => {
    if (!joined || mic === 'ok' || mic === 'insecure') return;
    let status = null;
    const recheck = () => checkMic().then((m) => m.state === 'ok' && micIs(m));
    navigator.permissions?.query({ name: 'microphone' }).then((s) => { status = s; s.onchange = recheck; }).catch(() => {});
    const onVisible = () => document.visibilityState === 'visible' && recheck();
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); if (status) status.onchange = null; };
  }, [joined, mic]);

  // Sound that stopped (a call, the lock screen, the mic): resume on its own if the phone lets us,
  // otherwise one tap brings it back, rebuilding the audio if resuming isn't enough.
  async function fixSound() {
    const p = phone.current;
    await p.player.ctx.resume().catch(() => {});
    if (p.player.state() !== 'running') {
      p.player.close();
      p.player = newPlayer();
      p.player.setClock(p.clock);
    }
    p.quiet = 0;
    setStuck(false);
  }

  useEffect(() => {
    if (!joined) return;
    const p = phone.current;
    let ticks = 0, busy = false;
    const loop = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        if (++ticks % 60 === 0) {
          // Clocks drift, so re-measure every 30 s. Over a slow link one reading can be tens of ms
          // off, so only near-best round trips count, and each only moves the clock 30% of the way.
          const fresh = await measureClock();
          p.bestRtt = Math.min(p.bestRtt ?? p.clock.rttMs, fresh.rttMs);
          if (fresh.rttMs <= p.bestRtt * 1.25 + 4) {
            const offsetMs = p.clock.offsetMs + 0.3 * (fresh.offsetMs - p.clock.offsetMs);
            p.player.setClock(p.clock = { offsetMs, rttMs: fresh.rttMs });
          }
        }
        const state = await api(`/rooms/${code}/devices/${p.id}/ping`, { method: 'POST', body: { ...p.clock, ...p.player.stats, mic: p.mic } });
        p.player.update(state, p.id);
        setRoom(state);
        setError('');
        p.quiet = p.player.state() === 'running' ? 0 : (p.quiet || 0) + 1;
        setStuck(p.quiet >= 3);
        const cal = state.calibration;
        if (cal?.status === 'listening' && cal.id !== p.calSeen && p.id in cal.slots) {
          p.calSeen = cal.id;
          takePart({ player: p.player, code, cal, me: p.id, offsetMs: p.clock.offsetMs, onPhase: (n, left) => { setPhase(n); setCount(left); } })
            .then((r) => { if (!r.ok) setPhase('missed'); });
        }
        if (cal && cal.id === p.calSeen && cal.status !== 'listening') {
          const placed = !!state.devices.find((d) => d.id === p.id)?.placed;
          setPhase((old) => (old === 'thinking' || old === 'listening' ? (placed ? 'placed' : 'missed') : old));
        }
      } catch (e) {
        setError(e.message);
      } finally {
        busy = false;
      }
    }, 500);
    return () => clearInterval(loop);
  }, [joined, code]);

  useEffect(() => {
    if (phase !== 'placed' && phase !== 'missed') return;
    const t = setTimeout(() => setPhase(null), 3500);
    return () => clearTimeout(t);
  }, [phase]);

  if (!joined) {
    return (
      <div className="phone">
        <div className="stage__blob stage__blob--b" style={{ opacity: 0.12 }} />
        <div className="phone__top"><span className="logo">Roomfull</span><span className="tag">{formatCode(code)}</span></div>
        <main className="phone__main phone__main--center">
          <h1 className="display phone__hello misreg" style={{ textAlign: 'center' }}>Who's this?</h1>
          <form onSubmit={start} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <input className="phone__field" placeholder="Nickname" maxLength={16} autoComplete="off" autoFocus aria-label="Nickname"
              value={name} onChange={(e) => setName(e.target.value)} />
            {error && <span className="error" role="alert">{error}</span>}
            <button className="phone__go" type="submit" disabled={!name.trim()}>Join</button>
          </form>
          <Link to="/" className="tag" style={{ alignSelf: 'center' }}>Wrong code?</Link>
        </main>
      </div>
    );
  }

  const me = room?.devices.find((d) => d.id === phone.current.id);
  const side = me ? channelLabel(me, room.mix) : null;
  const muted = me ? mixGain(me, room.devices, room.mix) === 0 : false;
  const others = room ? room.devices.filter((d) => d.online && d.id !== phone.current.id) : [];
  const playing = !!room?.playback;
  const calOn = room?.calibration?.status === 'listening';
  const ink = phoneColor(me);

  return (
    <div className={`guest ${playing ? 'is-playing' : ''}`} style={{ '--ink': ink }}>
      <header className="guest__top">
        <span className="logo">Roomfull</span>
        <span className={`led ${error ? '' : playing ? 'led--live' : 'led--on'}`} title={error || (playing ? 'Playing' : 'Connected')} />
      </header>

      <main className="guest__hero" aria-live="polite">
        <Waves analyser={phone.current.player?.analyser} />
        {playing ? (
          <span className="display guest__word misreg">{muted ? 'Muted' : SIDE[side]}</span>
        ) : (
          <div className="guest__lobby">
            <span className="display guest__word guest__word--sm misreg">You're in!</span>
            <div className="phone__players">
              {others.map((d) => <span key={d.id} className="sticker" style={{ '--ink': phoneColor(d), '--tilt': phoneTilt(d) }}>{d.name}</span>)}
            </div>
          </div>
        )}
      </main>

      {mic && mic !== 'ok' && (
        <div className="guest__micwrap">
          <button className="guest__mic" onClick={askMic}>
            {micIcon}<span>{mic === 'blocked' ? 'Mic blocked' : mic === 'insecure' ? 'Turn on mic' : 'Allow mic'}</span>
          </button>
          {micNote && <span className="tag">{micNote}</span>}
        </div>
      )}

      <footer className="guest__foot">
        {me && <Readout me={me} room={room} />}
        {me && <MiniMap me={me} devices={room.devices} />}
      </footer>
      <div className="guest__name">
        <span><i className="swatch" style={{ background: ink }} />{me?.name || name}</span>
        <small>{room?.party.name}</small>
      </div>

      {calOn && mic !== 'ok' && !phase && (
        <div className="overlay overlay--cal">
          <span className="display">Map time</span>
          <button className="guest__mic guest__mic--big" onClick={askMic}>{micIcon}<span>Turn on mic</span></button>
        </div>
      )}
      {phase === 'countdown' && <div className="overlay overlay--cal"><span className="overlay__num" key={count}>{Math.max(1, count)}</span></div>}
      {(phase === 'listening' || phase === 'thinking') && (
        <div className="overlay overlay--cal">
          <div className="ears"><i /><i /><i /><i /><i /></div>
          <span className="display">{phase === 'listening' ? 'Listening' : 'Placing you'}</span>
        </div>
      )}
      {phase === 'placed' && <div className="overlay overlay--done"><span className="display">Found you</span>{side && <p>{SIDE[side]}</p>}</div>}
      {phase === 'missed' && <div className="overlay overlay--miss"><span className="display misreg">Missed</span></div>}
      {stuck && !phase && (
        <button className="overlay overlay--miss guest__fix" onClick={fixSound}>
          <span className="display misreg">Tap for sound</span>
        </button>
      )}
      {flash > 0 && <div className="flash" key={flash} onAnimationEnd={() => setFlash(0)} />}
    </div>
  );
}
