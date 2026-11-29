import { useEffect, useState } from 'react';
import { Icon } from '../ui';
import { phoneColor } from '../../hooks/useRoom';

// Where a calibration round is, from the server clock.
export function calPhase(cal, now) {
  if (cal?.status !== 'listening') return { name: cal?.status || 'idle' };
  const slots = Object.keys(cal.slots).length;
  if (now < cal.startAt) return { name: 'countdown', left: Math.max(1, Math.ceil((cal.startAt - now) / 1000)), slots };
  const end = cal.startAt + cal.recordSeconds * 1000;
  if (now < end) {
    const beep = Math.floor(((now - cal.startAt) / 1000 - cal.leadInS) / cal.slotSeconds);
    return { name: 'listening', beep: Math.max(-1, Math.min(slots - 1, beep)), slots };
  }
  return { name: 'finding', reported: cal.reported.length, slots };
}

// Why a phone is not on the map, in a few words.
function why(d, cal) {
  if (!d.online) return 'offline';
  if (d.mic === 'insecure') return 'needs https';
  if (d.mic === 'blocked') return 'mic blocked';
  if (d.mic !== 'ok') return 'mic off';
  const unplaced = cal?.result?.unplaced?.[d.id];
  if (unplaced) return unplaced.toLowerCase();
  if (cal && !(d.id in (cal.slots || {}))) return 'joined after';
  return 'not mapped yet';
}

// Top right: how much of the room is mapped, and the button that maps it.
export default function Calibration({ room, phase, mixer, host, onFocus }) {
  const [open, setOpen] = useState(false);
  useEffect(() => onFocus(open), [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const online = room.devices.filter((d) => d.online);
  const mapped = online.filter((d) => d.placed);
  const ready = online.filter((d) => d.mic === 'ok').length;
  const unmapped = room.devices.filter((d) => !d.placed);
  const cal = room.calibration;
  const turn = (change) => mixer.attempt(() => host('/view', { method: 'PATCH', body: { ...room.view, ...change } }));

  let status;
  if (phase.name === 'countdown') status = <div className="room__status"><span className="room__count" style={{ color: 'var(--orange)' }}>{phase.left}</span><span className="tag">music dips</span></div>;
  else if (phase.name === 'listening') status = (
    <div className="room__status">
      <span className="tag"><span className="led led--live" /> listening · {Math.max(1, phase.beep + 1)}/{phase.slots}</span>
      <div className="progress">{Array.from({ length: phase.slots }, (_, k) => <i key={k} className={k < phase.beep ? 'done' : k === phase.beep ? 'now' : ''} />)}</div>
    </div>
  );
  else if (phase.name === 'finding') status = (
    <div className="room__status">
      <span className="tag"><span className="led led--live" /> placing · {phase.reported}/{phase.slots}</span>
      <button className="btn btn--sm orange" onClick={mixer.attempt(() => host('/calibration/finish'))}>Map who's in</button>
    </div>
  );
  else status = (
    <button className="btn btn--lg btn--ink orange" disabled={ready < 2} onClick={mixer.attempt(() => host('/calibrate'))}>
      {mapped.length ? 'Recalibrate' : 'Start calibration'}
    </button>
  );

  return (
    <section className={`room ${open ? 'is-open' : ''}`} aria-label="Room"
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <span className="tag">Room</span>
      <div className="room__count"><b>{mapped.length}</b><span>/{online.length}</span></div>
      <span className="tag">on the map</span>
      {status}
      <div className="room__more">
        {ready < 2 && phase.name === 'idle' && <span className="tag" style={{ color: 'var(--yellow)' }}>needs 2 mics on</span>}
        {cal?.status === 'done' && <span className="stamp stamp--ok">mapped {Object.keys(cal.result.placements).length}{cal.result.rmsCm ? ` · ±${cal.result.rmsCm} cm` : ''}</span>}
        {cal?.status === 'failed' && <span className="stamp stamp--bad">{cal.result.error}</span>}
        {mapped.length > 1 && (
          <div className="row-tight" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn--sm btn--flat" aria-label="Turn map left" onClick={turn({ rotateDeg: (room.view.rotateDeg - 90) % 360 })}>{Icon.turnL}</button>
            <button className="btn btn--sm btn--flat" aria-label="Swap left and right" onClick={turn({ flip: !room.view.flip })}>{Icon.swap} L/R</button>
            <button className="btn btn--sm btn--flat" aria-label="Turn map right" onClick={turn({ rotateDeg: (room.view.rotateDeg + 90) % 360 })}>{Icon.turnR}</button>
          </div>
        )}
        {unmapped.length > 0 && (
          <ul className="room__list">
            {unmapped.map((d, i) => (
              <li key={d.id} style={{ '--i': i, opacity: d.online ? 1 : 0.45 }}><span>{d.name}</span><span className="swatch" style={{ background: phoneColor(d) }} /><em>{why(d, cal)}</em></li>
            ))}
          </ul>
        )}
        {phase.name === 'idle' && <span className="dim" style={{ fontSize: 14 }}>Spread phones out, volume up.</span>}
      </div>
    </section>
  );
}
