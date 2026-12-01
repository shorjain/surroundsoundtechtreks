import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import PhoneMap from '../components/PhoneMap';
import InviteTab from '../components/room/InviteTab';
import Calibration, { calPhase } from '../components/room/Calibration';
import SoundControl from '../components/room/SoundControl';
import { DeskOnly, Page } from '../components/ui';
import { phoneColor, phoneTilt, useMixer, useRoom, useServerNow } from '../hooks/useRoom';
import { followPlayback, levels, wakeMonitor } from '../services/monitor';
import { usePublicOrigin } from '../services/publicUrl';

// The host's one screen: the room map, the join code top left, the room top right, the desk below.
export default function Room() {
  const { code } = useParams();
  const { room, error, hostToken, host, refresh } = useRoom(code, 700);
  const mixer = useMixer(host, refresh);
  const pub = usePublicOrigin();
  const busy = room?.calibration?.status === 'listening';
  const now = useServerNow(busy ? 60 : 1000);
  const stage = useRef(null);
  const beats = useRef(null);
  const [focus, setFocus] = useState({});
  const focused = Object.values(focus).some(Boolean);
  const focusOn = (key) => (on) => setFocus((f) => (f[key] === on ? f : { ...f, [key]: on }));

  // Parallax, and the browser's audio unlock on the first click.
  useEffect(() => {
    let frame = 0;
    const move = (e) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        stage.current?.style.setProperty('--px', ((e.clientX / innerWidth) * 2 - 1).toFixed(3));
        stage.current?.style.setProperty('--py', ((e.clientY / innerHeight) * 2 - 1).toFixed(3));
      });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerdown', wakeMonitor);
    return () => { removeEventListener('pointermove', move); removeEventListener('pointerdown', wakeMonitor); cancelAnimationFrame(frame); };
  }, []);

  // Live levels -> CSS variables, and a ring on each bass hit. Only the map and the desk read the
  // variables, so only they get them, and only when they move: restyling the whole screen every
  // frame starves the main thread, which is also what carries the shared tab's audio out.
  useEffect(() => {
    let raf, sl = 0, sr = 0, avg = 0.05, last = 0, shown = '';
    const loop = (t) => {
      const { l, r, bass } = levels();
      sl = l > sl ? l : sl * 0.9 + l * 0.1;
      sr = r > sr ? r : sr * 0.9 + r * 0.1;
      const key = `${sl.toFixed(2)}|${sr.toFixed(2)}`;
      if (key !== shown && stage.current) {
        shown = key;
        for (const el of stage.current.querySelectorAll(':scope > .stage__map, :scope > .dock')) {
          el.style.setProperty('--lvlL', sl.toFixed(2));
          el.style.setProperty('--lvlR', sr.toFixed(2));
          el.style.setProperty('--lvl', Math.max(sl, sr).toFixed(2));
        }
      }
      if (bass > 0.3 && bass > avg * 1.3 && t - last > 280 && beats.current) {
        last = t;
        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        ring.setAttribute('r', '40');
        ring.setAttribute('class', 'beat');
        ring.style.setProperty('--ink', ['#ff4fae', '#38d6f5', '#ffd24a', '#ff7a3d'][Math.floor(t / 300) % 4]);
        ring.addEventListener('animationend', () => ring.remove());
        beats.current.appendChild(ring);
      }
      avg = avg * 0.96 + bass * 0.04;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => { if (room) followPlayback(room.playback, code, room.track); }, [room?.playback?.id, code]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!hostToken) return <Page><h1 className="display">Not your party</h1><p className="dim">Only the computer that made {code} can run it.</p><Link className="btn pink" style={{ alignSelf: 'flex-start' }} to="/admin">Your parties</Link></Page>;
  if (!room) return <Page>{error ? <><h1 className="display">Party's over</h1><p className="error">{error}</p><Link className="btn pink" style={{ alignSelf: 'flex-start' }} to="/admin">Your parties</Link></> : <span className="tag">Loading…</span>}</Page>;

  const mix = mixer.withPending('/mix', room.mix);
  const phones = room.devices.map((d) => mixer.withPending(`/devices/${d.id}`, d));
  const bench = phones.filter((p) => !p.placed);
  const placed = phones.filter((p) => p.placed);
  const phase = calPhase(room.calibration, now);
  const cal = room.calibration;
  const beeping = (d) => busy && phase.name === 'listening' && cal.slots[d.id] === phase.beep;

  return (
    <div className={`stage ${focused ? 'is-focus' : ''} ${room.playback ? 'is-live' : ''}`} ref={stage}>
      <div className="stage__dots" />
      <div className="stage__blob stage__blob--a" />
      <div className="stage__blob stage__blob--b" />
      <div className="stage__blob stage__blob--c" />
      <div className="stage__map">
        <PhoneMap devices={phones} calibration={cal} now={now} playing={!!room.playback} mix={mix} beatsRef={beats} />
      </div>

      <div className="masthead">
        <Link to="/admin" className="logo">Roomfull</Link>
        <span className="masthead__party">{room.party.name}</span>
      </div>

      {phase.name === 'countdown' && <div className="countdown" key={phase.left}><span>{phase.left}</span></div>}

      {(bench.length > 0 || phones.length === 0) && (
        <div className="bench">
          <span className="tag">{phones.length === 0 ? 'Waiting for phones' : placed.length ? 'Not on the map' : 'In the room'}</span>
          <div className="bench__row">
            {bench.map((d) => (
              <span key={d.id} className={`sticker ${d.online ? '' : 'off'} ${beeping(d) ? 'beep' : ''}`}
                style={{ '--ink': phoneColor(d), '--tilt': phoneTilt(d) }}>{d.name}</span>
            ))}
          </div>
        </div>
      )}

      <InviteTab room={room} pub={pub} onFocus={focusOn('join')} />
      <Calibration room={room} phase={phase} mixer={mixer} host={host} onFocus={focusOn('room')} />
      <SoundControl room={room} phones={phones} mix={mix} mixer={mixer} host={host} hostToken={hostToken} onFocus={focusOn('dock')} />
      <DeskOnly />
    </div>
  );
}
