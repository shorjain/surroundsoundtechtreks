import { useRef, useState } from 'react';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const snap = (v, step) => Math.round(v / step) * step;

// Keyboard for both controls: arrows step, PageUp/Down step x10, Home/End jump.
function keyStep(e, value, { min, max, step }, onChange) {
  const big = step * 10;
  const next = { ArrowUp: value + step, ArrowRight: value + step, ArrowDown: value - step, ArrowLeft: value - step,
    PageUp: value + big, PageDown: value - big, Home: min, End: max }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  onChange(clamp(snap(next, step), min, max));
}

/** A channel fader: drag the cap up and down. */
export function Fader({ value, min = 0, max = 1, step = 0.01, ink, label, disabled, onChange }) {
  const track = useRef(null);
  const set = (clientY) => {
    const r = track.current.getBoundingClientRect();
    onChange(clamp(snap(min + (1 - (clientY - r.top) / r.height) * (max - min), step), min, max));
  };
  const down = (e) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    set(e.clientY);
  };
  const pos = (value - min) / (max - min);
  return (
    <div className={`fader ${disabled ? 'is-off' : ''}`} style={{ '--pos': pos, '--ink': ink }}
      role="slider" tabIndex={disabled ? -1 : 0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
      aria-orientation="vertical" onKeyDown={(e) => !disabled && keyStep(e, value, { min, max, step }, onChange)}
      onPointerDown={down} onPointerMove={(e) => e.buttons === 1 && !disabled && set(e.clientY)}>
      <div className="fader__track" ref={track}>
        <i className="fader__fill" />
        <i className="fader__cap" />
      </div>
    </div>
  );
}

/** A rotary knob: drag up/down (or scroll). Double-click resets. */
export function Knob({ value, min, max, step = 1, reset = 0, ink, label, text, onChange, size = 38 }) {
  const start = useRef(null);
  const [active, setActive] = useState(false);
  const range = max - min;
  const angle = -135 + ((value - min) / range) * 270;
  const zero = -135 + ((clamp(reset, min, max) - min) / range) * 270;
  const arc = (a0, a1, r) => {
    const p = (a) => [Math.sin((a * Math.PI) / 180) * r, -Math.cos((a * Math.PI) / 180) * r];
    const [x0, y0] = p(Math.min(a0, a1)), [x1, y1] = p(Math.max(a0, a1));
    return `M ${x0} ${y0} A ${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  return (
    <div className={`knob ${active ? 'is-active' : ''}`} style={{ '--ink': ink }}>
      <svg width={size} height={size} viewBox="-20 -20 40 40" role="slider" tabIndex={0} aria-label={label}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={text}
        onKeyDown={(e) => keyStep(e, value, { min, max, step }, onChange)}
        onDoubleClick={() => onChange(reset)}
        onWheel={(e) => { e.preventDefault(); onChange(clamp(snap(value - Math.sign(e.deltaY) * step, step), min, max)); }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { y: e.clientY, v: value }; setActive(true); }}
        onPointerMove={(e) => start.current && onChange(clamp(snap(start.current.v + ((start.current.y - e.clientY) / 140) * range, step), min, max))}
        onPointerUp={() => { start.current = null; setActive(false); }}>
        <path d={arc(-135, 135, 16)} className="knob__track" />
        {value !== reset && <path d={arc(zero, angle, 16)} className="knob__value" />}
        <circle r="11" className="knob__cap" />
        <line x1="0" y1="-3" x2="0" y2="-10" className="knob__tick" transform={`rotate(${angle})`} />
      </svg>
      <span className="knob__label">{active ? text : label}</span>
    </div>
  );
}

/**
 * Segmented level meter driven by CSS variables on the console: --lvlL / --lvlR (0..1, live)
 * times this meter's --sl / --sr (its share of each side) and --g (its gain).
 */
export function VU({ sl, sr, g, horizontal }) {
  const own = { ...(sl != null && { '--sl': sl }), ...(sr != null && { '--sr': sr }), ...(g != null && { '--g': g }) }; // else inherited
  return <div className={`vu ${horizontal ? 'vu--h' : ''}`} style={own}><i /></div>;
}
