import { useEffect, useState } from 'react';
import { api } from './api';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

// The dev server's https tunnel address, once it's up (vite.config.js), or null.
export async function tunnelUrl() {
  if (!import.meta.env.DEV) return null;
  try {
    const t = await (await fetch('/__tunnel', { cache: 'no-store' })).json();
    return t.state === 'ready' ? t.url : null;
  } catch { return null; }
}

// A phone that opened the plain-http Wi-Fi address can't use its mic. Move it to the https tunnel
// as soon as there is one (before it joins, so nothing is lost).
export function useHttpsUpgrade(enabled = true) {
  useEffect(() => {
    if (!enabled || location.protocol === 'https:' || LOOPBACK.includes(location.hostname) || !import.meta.env.DEV) return;
    let stop = false, timer;
    const poll = () => fetch('/__tunnel', { cache: 'no-store' }).then((r) => r.json()).then((t) => {
      if (stop) return;
      if (t.state === 'ready') location.replace(t.url + location.pathname + location.search);
      else if (t.state === 'starting') timer = setTimeout(poll, 2000);
    }, () => {});
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [enabled]);
}

/**
 * The address phones should open, and whether their mics will work there (needs https).
 * Order: VITE_PUBLIC_URL, then the dev server's Cloudflare tunnel (vite.config.js), then this
 * computer's Wi-Fi address. A deployed site is already its own public https address.
 * Returns { origin, secure, tunnel: 'off' | 'missing' | 'starting' | 'ready' | 'failed' }.
 */
export function usePublicOrigin() {
  const fixed = (import.meta.env.VITE_PUBLIC_URL || '').replace(/\/$/, '');
  const local = LOOPBACK.includes(location.hostname);
  const [lan, setLan] = useState(null);
  const [tunnel, setTunnel] = useState({ state: import.meta.env.DEV && !fixed ? 'starting' : 'off', url: null });

  useEffect(() => {
    if (fixed || !local) return;
    api('/network').then(({ lanIp }) => lanIp && setLan(`http://${lanIp}:${location.port}`), () => {});
  }, [fixed, local]);

  useEffect(() => {
    if (fixed || !import.meta.env.DEV) return;
    let stop = false, timer;
    const poll = () => fetch('/__tunnel', { cache: 'no-store' }).then((r) => r.json()).then((t) => {
      if (stop) return;
      setTunnel(t);
      if (t.state === 'starting') timer = setTimeout(poll, 1500);
    }, () => { if (!stop) setTunnel({ state: 'off', url: null }); });
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [fixed]);

  if (fixed) return { origin: fixed, secure: fixed.startsWith('https:'), tunnel: 'off' };
  if (tunnel.state === 'ready') return { origin: tunnel.url, secure: true, tunnel: 'ready' };
  const origin = local ? lan || location.origin : location.origin;
  return { origin, secure: origin.startsWith('https:'), tunnel: tunnel.state };
}
