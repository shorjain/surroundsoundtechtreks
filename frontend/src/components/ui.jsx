import { useState } from 'react';
import { Link } from 'react-router-dom';

const svg = (d, size = 18, extra = {}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...extra}>{d}</svg>
);
export const Icon = {
  play: <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg>,
  stop: <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="1.5" /></svg>,
  pin: svg(<><path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" /></>, 14),
  turnL: svg(<><path d="M4 12a8 8 0 1 0 3-6.2" /><path d="M4 4v5h5" /></>, 16),
  turnR: svg(<><path d="M20 12a8 8 0 1 1-3-6.2" /><path d="M20 4v5h-5" /></>, 16),
  swap: svg(<><path d="M7 7h13l-3-3M17 17H4l3 3" /></>, 16),
  copy: svg(<><rect x="9" y="9" width="11" height="11" rx="1" /><path d="M5 15V5a1 1 0 0 1 1-1h9" /></>, 15),
  next: <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 5l10 7-10 7z" /><rect x="16" y="5" width="3" height="14" /></svg>,
  desk: svg(<><rect x="2" y="4" width="20" height="13" rx="1" /><path d="M8 21h8M12 17v4" /></>, 28),
};

// The team's disco ball (from the Create party room page), swinging on its string.
export function DiscoBall({ size = 60, style }) {
  return (
    <svg className="disco" width={size} height={size * 64 / 60} viewBox="0 0 56 60" aria-hidden="true" style={style}>
      <line x1="28" y1="0" x2="28" y2="10" stroke="var(--dim)" strokeWidth="2" />
      <circle cx="28" cy="34" r="22" fill="var(--paper-3)" stroke="var(--green)" strokeWidth="2" />
      <g stroke="var(--green)" strokeOpacity="0.55" strokeWidth="1" fill="none">
        <ellipse cx="28" cy="34" rx="22" ry="8" />
        <ellipse cx="28" cy="34" rx="22" ry="16" />
        <ellipse cx="28" cy="34" rx="8" ry="22" />
        <ellipse cx="28" cy="34" rx="16" ry="22" />
        <line x1="6" y1="34" x2="50" y2="34" />
        <line x1="28" y1="12" x2="28" y2="56" />
      </g>
      <rect className="disco__glint" x="14" y="22" width="6" height="6" fill="var(--aqua)" />
      <rect className="disco__glint" x="32" y="38" width="6" height="6" fill="var(--pink)" />
      <rect className="disco__glint" x="34" y="20" width="4" height="4" fill="var(--cream)" />
    </svg>
  );
}

// Tiny printed level meter: n cells, lit up to `level` (0..1).
export function Meter({ level, cells = 18 }) {
  return (
    <div className="meter" role="meter" aria-valuenow={Math.round(level * 100)} aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: cells }, (_, k) => {
        const on = k / cells < level;
        return <i key={k} className={`${on ? 'on' : ''} ${k > cells * 0.7 ? 'hot' : ''} ${k > cells * 0.9 ? 'clip' : ''}`} />;
      })}
    </div>
  );
}

// A range input whose printed track fills up to its value.
export function Range({ value, min, max, ink, style, ...rest }) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return <input type="range" value={value} min={min} max={max} style={{ '--fill': fill, ...(ink && { '--ink': ink }), ...style }} {...rest} />;
}

// Host pages that aren't the console: logo bar and a page column.
export function Page({ children, right }) {
  return (
    <div className="page">
      <header className="page__top">
        <Link to="/admin" className="logo">Roomfull</Link>
        <span className="tag">Host</span>
        <div style={{ flex: 1 }} />
        {right}
      </header>
      <main className="page__body">{children}</main>
      <DeskOnly />
    </div>
  );
}

// Shown only on phones that open a host page.
export function DeskOnly() {
  const [dismissed, setDismissed] = useState(false);
  return (
    <div className={`desk-only ${dismissed ? 'is-dismissed' : ''}`}>
      {Icon.desk}
      <span className="logo" style={{ fontSize: 34 }}>Roomfull</span>
      <p className="dim" style={{ margin: 0 }}>Hosting works best on a computer.</p>
      <div style={{ display: 'flex', gap: 12 }}>
        <Link className="btn pink" to="/">Join a party</Link>
        <button className="btn btn--flat" onClick={() => setDismissed(true)}>Stay</button>
      </div>
    </div>
  );
}
