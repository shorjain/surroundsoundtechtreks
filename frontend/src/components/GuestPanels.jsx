import { useEffect, useRef } from 'react';
import { phoneColor } from '../hooks/useRoom';
import { mixGain, mixStereo } from '../services/mixer';

const INKS = ['#38d6f5', '#ffd24a', '#ff4fae'];

// What this phone is playing: full-bleed printed bars, mirrored round the middle.
export function Waves({ analyser }) {
  const canvas = useRef(null);
  useEffect(() => {
    if (!analyser) return;
    const c = canvas.current, g = c.getContext('2d');
    const bins = new Uint8Array(analyser.frequencyBinCount);
    let frame;
    const draw = (t) => {
      const dpr = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      analyser.getByteFrequencyData(bins);
      const n = 28, gap = 4, bw = (w - gap * (n - 1)) / n, mid = h / 2;
      for (let k = 0; k < n; k++) {
        const a = Math.floor(2 * Math.pow(bins.length / 2, k / n)), b = Math.max(a + 1, Math.floor(2 * Math.pow(bins.length / 2, (k + 1) / n)));
        let v = 0;
        for (let i = a; i < b; i++) v = Math.max(v, bins[i]);
        const idle = 2 + Math.sin(t / 600 + k * 0.45) * 1.5;
        const half = Math.max(idle, (v / 255) ** 1.4 * (mid - 4));
        const x = k * (bw + gap);
        g.fillStyle = INKS[Math.min(2, Math.floor((k / n) * 3))];
        g.globalAlpha = 0.85;
        g.fillRect(x + 3, mid - half + 3, bw, half * 2); // the off-register plate
        g.globalAlpha = 1;
        g.fillStyle = '#f6f1ff';
        g.fillRect(x, mid - half, bw, half * 2);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [analyser]);
  return <canvas ref={canvas} className="guest__waves" aria-hidden="true" />;
}

// This phone's strip of the host's mixer: little meters, read only.
export function Readout({ me, room }) {
  const { mix, devices } = room;
  const { left, right } = mixStereo(me, mix);
  const pan = left + right ? (right - left) / (left + right) : 0;
  const gain = mixGain(me, devices, mix);
  const bi = (x) => ({ height: `${Math.abs(x) * 50}%`, [x >= 0 ? 'bottom' : 'top']: '50%' });
  return (
    <div className="readout" aria-label="Your mix">
      <div className="readout__col" title={`Level ${Math.round(gain * 100)}%`}><div className="readout__bar"><i style={{ height: `${Math.min(1, gain / 2) * 100}%`, background: 'var(--pink)' }} /></div><span>vol</span></div>
      <div className="readout__col" title="Side"><div className="readout__pan"><i style={{ left: `${(pan + 1) * 50}%` }} /></div><span>{pan < -0.33 ? 'L' : pan > 0.33 ? 'R' : 'C'}</span></div>
      <div className="readout__col" title={`Bass ${mix.bassDb} dB`}><div className="readout__bar readout__bar--bi"><i style={{ ...bi(mix.bassDb / 12), background: 'var(--aqua)' }} /></div><span>low</span></div>
      <div className="readout__col" title={`Treble ${mix.trebleDb} dB`}><div className="readout__bar readout__bar--bi"><i style={{ ...bi(mix.trebleDb / 12), background: 'var(--yellow)' }} /></div><span>hi</span></div>
      <div className="readout__col" title={`Delay ${me.delayMs} ms`}><div className="readout__bar readout__bar--bi"><i style={{ ...bi(me.delayMs / 150), background: 'var(--orange)' }} /></div><span>dly</span></div>
      <div className="readout__col" title={`Limiter ${mix.limiter ? 'on' : 'off'}`}><span className={`led ${mix.limiter ? 'led--on' : ''}`} /><span>lim</span></div>
    </div>
  );
}

// The room from above, with this phone marked.
export function MiniMap({ me, devices }) {
  const placed = devices.filter((d) => d.placed && d.online);
  const W = 200, H = 150;
  const reach = Math.max(1, ...placed.flatMap((d) => [Math.abs(d.placed.x) * 0.75, Math.abs(d.placed.y)]));
  const s = Math.min(56 / reach, 60);
  const at = (d) => [W / 2 + d.placed.x * s, H / 2 - d.placed.y * s];
  return (
    <svg className="minimap" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={me.placed ? 'You on the room map' : 'Room map'}>
      {[1, 2].map((k) => <circle key={k} cx={W / 2} cy={H / 2} r={k * s} fill="none" stroke="#3a2b6b" strokeWidth="1.5" strokeDasharray="4 4" />)}
      <path d={`M ${W / 2 - 5} 12 L ${W / 2} 4 L ${W / 2 + 5} 12 Z`} fill="#b9aedd" />
      <circle cx={W / 2} cy={H / 2} r="3" fill="none" stroke="#f6f1ff" strokeWidth="1.5" />
      {placed.filter((d) => d.id !== me.id).map((d) => {
        const [x, y] = at(d);
        return <rect key={d.id} x={x - 5} y={y - 5} width="10" height="10" rx="1.5" fill={phoneColor(d)} opacity="0.8" />;
      })}
      {me.placed && (() => {
        const [x, y] = at(me);
        return (
          <g transform={`translate(${x} ${y})`}>
            <circle r="12" fill="none" stroke={phoneColor(me)} strokeWidth="2"><animate attributeName="r" values="9;22;9" dur="2s" repeatCount="indefinite" /><animate attributeName="opacity" values="1;0;1" dur="2s" repeatCount="indefinite" /></circle>
            <rect x="-6" y="-6" width="15" height="15" rx="2" fill="#120a2a" />
            <rect x="-8" y="-8" width="15" height="15" rx="2" fill={phoneColor(me)} stroke="#f6f1ff" strokeWidth="1.5" />
          </g>
        );
      })()}
      {!me.placed && <text x={W / 2} y={H - 10} textAnchor="middle" fill="#7768b5" fontFamily="Space Mono" fontSize="10">?</text>}
    </svg>
  );
}
