import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { measureClock } from '../services/sync';

// The host's view of one room: polled every `everyMs`, plus `host()` for host-only actions.
export function useRoom(code, everyMs = 1000) {
  const hostToken = localStorage.getItem(`host:${code}`);
  const [room, setRoom] = useState(null);
  const [error, setError] = useState('');

  const refresh = useCallback(
    () => api(`/rooms/${code}`).then((r) => { setRoom(r); setError(''); }, (e) => setError(e.message)),
    [code],
  );
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, everyMs);
    return () => clearInterval(timer);
  }, [refresh, everyMs]);

  const host = useCallback(
    (path, options = {}) => api(`/rooms/${code}${path}`, { method: 'POST', hostToken, ...options }),
    [code, hostToken],
  );
  return { room, error, hostToken, host, refresh };
}

// Server time, ticking every `everyMs` (fast while something is animating).
export function useServerNow(everyMs) {
  const offset = useRef(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { measureClock().then((c) => { offset.current = c.offsetMs; }, () => {}); }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset.current), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

// Mixer edits show at once and are sent a moment later; until the server catches up, our value
// wins over the polled one so sliders don't jump back.
export function useMixer(host, refresh) {
  const pending = useRef({});
  const [, redraw] = useState(0);
  const [message, setMessage] = useState('');

  const change = useCallback((path, body) => {
    const old = pending.current[path];
    clearTimeout(old?.timer);
    const unsent = { ...(old?.unsent || {}), ...body };
    const entry = { body: { ...(old && old.until > Date.now() ? old.body : {}), ...body }, unsent, until: Date.now() + 2000 };
    entry.timer = setTimeout(() => {
      entry.unsent = {};
      host(path, { method: 'PATCH', body: unsent }).catch((e) => setMessage(e.message));
    }, 80);
    pending.current[path] = entry;
    redraw((n) => n + 1);
  }, [host]);

  const withPending = (path, value) => {
    const p = pending.current[path];
    return p && p.until > Date.now() ? { ...value, ...p.body } : value;
  };
  const attempt = (action) => async () => {
    setMessage('');
    try { await action(); await refresh(); } catch (e) { setMessage(e.message); }
  };
  return { change, withPending, attempt, message, setMessage };
}

// Riso inks for phones, by join order. The same phone has the same colour on every screen.
export const PHONE_COLORS = ['#ff4fae', '#38d6f5', '#ffd24a', '#ff7a3d', '#4ff08a', '#ab8cff'];
export const phoneColor = (device) => PHONE_COLORS[(device?.joinIndex ?? 0) % PHONE_COLORS.length];
export const phoneTilt = (device) => `${(((device?.joinIndex ?? 0) * 37) % 9) - 4}deg`;
export const formatCode = (code = '') => `${code.slice(0, 3)} ${code.slice(3)}`;
export const sideOf = (pan) => (pan == null ? null : pan < -0.33 ? 'L' : pan > 0.33 ? 'R' : 'L + R');
