import { useEffect, useState } from 'react';
import { phoneColor } from '../hooks/useRoom';
import { mixGain, mixStereo } from '../services/mixer';

const RIPPLE_MS = 1400;

function useSize() {
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  return size;
}

/**
 * The room from above, filling the console. Positions are metres from the server, already turned
 * the way the host set them and centred on the phones' middle. Up is the front; left is left.
 * The corners cover the screen's corners, so phones are fitted into the cross between them.
 */
export default function PhoneMap({ devices, calibration, now, playing, mix, beatsRef, top = 170, bottom = 120 }) {
  const { w, h } = useSize();
  const placed = devices.filter((d) => d.placed);
  const cx = w / 2, cy = (top + h - bottom) / 2;
  const halfX = Math.max(160, w / 2 - 170), halfY = Math.max(110, (h - bottom - top) / 2 - 40);
  const reachX = Math.max(1.2, ...placed.map((d) => Math.abs(d.placed.x)));
  const reachY = Math.max(1.2, ...placed.map((d) => Math.abs(d.placed.y)));
  const scale = Math.min(halfX / reachX, halfY / reachY, 190);
  const rings = Math.min(8, Math.ceil(Math.hypot(w, h) / 2 / scale));

  // Beep ripples while calibrating: each phone's slot, timed on the server clock.
  const ripples = [];
  if (calibration?.status === 'listening' && now) {
    for (const [id, slot] of Object.entries(calibration.slots)) {
      const at = calibration.startAt + (calibration.leadInS + slot * calibration.slotSeconds) * 1000;
      const t = (now - at) / RIPPLE_MS;
      const d = devices.find((x) => x.id === id);
      if (d?.placed && t >= 0 && t < 1) ripples.push({ d, t });
    }
  }

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={playing ? 'is-playing' : ''} role="img" aria-label={`Map of ${placed.length} phones`}>
      {/* metre rings around the listener */}
      {Array.from({ length: rings }, (_, k) => (
        <circle key={k} cx={cx} cy={cy} r={(k + 1) * scale} fill="none" stroke="#3a2b6b" strokeWidth="2"
          strokeDasharray={k % 2 ? '2 8' : '10 8'} />
      ))}
      <line x1={cx - halfX - 60} y1={cy} x2={cx + halfX + 60} y2={cy} stroke="#3a2b6b" strokeWidth="2" strokeDasharray="2 10" />
      <line x1={cx} y1={cy - halfY - 40} x2={cx} y2={cy + halfY + 40} stroke="#3a2b6b" strokeWidth="2" strokeDasharray="2 10" />
      <text x={cx + scale + 6} y={cy - 6} fill="#7768b5" fontFamily="Space Mono" fontSize="11">1 m</text>

      {/* front, left, right */}
      <g transform={`translate(${cx} ${cy - halfY - 26})`}>
        <path d="M -9 6 L 0 -8 L 9 6 Z" fill="#f6f1ff" />
        <text y="22" textAnchor="middle" fill="#b9aedd" fontFamily="Space Mono" fontWeight="700" fontSize="11" letterSpacing="1">FRONT</text>
      </g>
      <Letter x={cx - halfX - 46} y={cy} ink="#38d6f5">L</Letter>
      <Letter x={cx + halfX + 46} y={cy} ink="#ff4fae">R</Letter>

      {/* listener, and the beat rings that leave it */}
      <g ref={beatsRef} transform={`translate(${cx} ${cy})`} />
      <g transform={`translate(${cx} ${cy})`} opacity="0.9">
        <circle r="7" fill="none" stroke="#f6f1ff" strokeWidth="2" className="listener" />
        <circle r="2" fill="#f6f1ff" />
      </g>

      {ripples.map(({ d, t }) => (
        <circle key={`r-${d.id}`} className="ripple" cx={cx + d.placed.x * scale} cy={cy - d.placed.y * scale}
          r={18 + t * 240} stroke={phoneColor(d)} opacity={1 - t} strokeDasharray={t > 0.5 ? '6 6' : undefined} />
      ))}

      {placed.map((d, i) => {
        const e = d.placed.ellipse || {};
        const ink = phoneColor(d);
        const x = cx + d.placed.x * scale, y = cy - d.placed.y * scale;
        const tilt = ((d.joinIndex * 37) % 9) - 4;
        const label = d.name.length > 12 ? `${d.name.slice(0, 11)}…` : d.name;
        const lw = label.length * 8.6 + 18;
        const share = mix ? mixStereo(d, mix) : { left: 0.7, right: 0.7 };
        const level = { '--sl': share.left, '--sr': share.right, '--g': d.online && mix ? mixGain(d, devices, mix) : 0 };
        return (
          <g key={d.id} className="pin" style={{ transform: `translate(${x}px, ${y}px)`, '--i': i, ...level }} opacity={d.online ? 1 : 0.35}>
            <ellipse rx={Math.max(10, (e.semiMajor || 0) * scale)} ry={Math.max(10, (e.semiMinor || 0) * scale)}
              transform={`rotate(${(-(e.angleRad || 0) * 180) / Math.PI})`} fill="none" stroke={ink} strokeWidth="1.5" strokeDasharray="3 4" opacity="0.7" />
            <circle r="30" className="pin__aura" stroke={ink} />
            <g className="pin__body">
              <g className="pin__pulse" transform={`rotate(${tilt})`}>
                <rect x="-11" y="-11" width="26" height="26" rx="3" fill="#120a2a" />
                <rect x="-15" y="-15" width="26" height="26" rx="3" fill={ink} stroke="#f6f1ff" strokeWidth="2" />
                <circle cx="-2" cy="-2" r="4" fill="#120a2a" />
              </g>
              <g transform={`translate(0 34) rotate(${-tilt / 2})`}>
                <rect x={-lw / 2 + 3} y="-11" width={lw} height="24" rx="3" fill={ink} opacity="0.5" />
                <rect x={-lw / 2} y="-14" width={lw} height="24" rx="3" fill="#120a2a" stroke={ink} strokeWidth="2" />
                <text y="3" textAnchor="middle" fill="#f6f1ff" fontFamily="Bricolage Grotesque" fontWeight="700" fontSize="15">{label}</text>
              </g>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

function Letter({ x, y, ink, children }) {
  return (
    <g transform={`translate(${x} ${y})`} fontFamily="Bricolage Grotesque" fontWeight="800" fontSize="44" textAnchor="middle" style={{ fontVariationSettings: '"wdth" 75' }}>
      <text x="3" y="17" fill={ink}>{children}</text>
      <text y="14" fill="#f6f1ff">{children}</text>
    </g>
  );
}
