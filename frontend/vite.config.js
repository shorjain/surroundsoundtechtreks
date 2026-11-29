import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Where cloudflared might be: CLOUDFLARED, PATH, or the usual install folders.
function findCloudflared() {
  const env = process.env;
  const candidates = [
    env.CLOUDFLARED,
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'cloudflared', 'cloudflared.exe'),
    env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)'], 'cloudflared', 'cloudflared.exe'),
    env.ProgramFiles && join(env.ProgramFiles, 'cloudflared', 'cloudflared.exe'),
    '/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (found) return found;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.split(/\r?\n/)[0].trim() : null;
}

// Running locally: open a free Cloudflare quick tunnel to this dev server, so phones get an https
// address (browsers only allow mics on https). The host page reads it from /__tunnel for the QR.
// TUNNEL=off skips it; VITE_PUBLIC_URL (a fixed address) skips it too.
function tunnel(skip) {
  const status = { state: 'off', url: null };
  let proc = null;
  return {
    name: 'roomfull-tunnel',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__tunnel', (_, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(status));
      });
      const exe = !skip && findCloudflared();
      if (!exe) { status.state = skip ? 'off' : 'missing'; return; }
      server.httpServer?.once('listening', () => {
        const { port } = server.httpServer.address();
        status.state = 'starting';
        proc = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { windowsHide: true });
        const read = (chunk) => {
          const url = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
          if (!url || status.url) return;
          status.url = url;
          waitUntilReachable(url).then(() => {
            status.state = 'ready';
            server.config.logger.info(`\n  \x1b[35m➜  Phones:\x1b[0m  ${url}\n`);
          });
        };
        proc.stdout.on('data', read);
        proc.stderr.on('data', read);
        proc.on('exit', () => Object.assign(status, { state: 'failed', url: null }));
      });
      const stop = () => proc?.kill();
      server.httpServer?.once('close', stop);
      process.once('exit', stop);
    },
  };
}

// A new tunnel address takes a few seconds to resolve; don't hand phones a dead link.
async function waitUntilReachable(url) {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(`${url}/__tunnel`, { cache: 'no-store' })).ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

export default defineConfig(({ mode }) => {
  const { VITE_PUBLIC_URL } = loadEnv(mode, process.cwd());
  return {
    plugins: [react(), tunnel(!!VITE_PUBLIC_URL || process.env.TUNNEL === 'off')],
    server: {
      port: 5173,
      strictPort: true, // Spotify's redirect address names this port
      // Phones only need to reach this one port: /api goes on to the backend on this computer.
      proxy: { '/api': 'http://127.0.0.1:8000' },
      allowedHosts: ['.trycloudflare.com', ...(VITE_PUBLIC_URL ? [new URL(VITE_PUBLIC_URL).hostname] : [])],
    },
  };
});
