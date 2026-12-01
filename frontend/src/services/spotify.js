// Host: log in to Spotify (PKCE, no secret) and play through the Web Playback SDK in this tab.
// Ported from phone-ranging frontend/surround.html. Needs Spotify Premium.
// The token stays in this browser; it never goes to our server.
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';
export const redirectUri = () => `${location.origin}/spotify`; // must be listed in the Spotify app's settings

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage blocked */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* storage blocked */ } },
};
export const getClientId = () => store.get('sp:client') || import.meta.env.VITE_SPOTIFY_CLIENT_ID || '';

const sp = { token: JSON.parse(store.get('sp:token') || 'null'), player: null, deviceId: null, status: '', error: false, track: null };
export const spotifyStatus = () => ({ loggedIn: !!sp.token, ready: !!sp.deviceId, status: sp.status, error: sp.error, track: sp.track });
const say = (status, error = false) => Object.assign(sp, { status, error });

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)));

// Leaves this page for Spotify's login; /spotify (SpotifyCallback.jsx) brings the host back to `room`.
export async function login(clientId, room) {
  store.set('sp:client', clientId);
  const verifier = random(), state = random();
  sessionStorage.setItem('sp:login', JSON.stringify({ verifier, state, room }));
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.href = `https://accounts.spotify.com/authorize?${new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state,
  })}`;
}

// Back from Spotify. Returns the room code the host came from.
export async function finishLogin(search) {
  const query = new URLSearchParams(search);
  const saved = JSON.parse(sessionStorage.getItem('sp:login') || 'null');
  sessionStorage.removeItem('sp:login');
  if (!saved || query.get('state') !== saved.state) throw new Error('This login did not start here. Try again from Sound control.');
  if (query.get('error')) throw Object.assign(new Error(`Spotify said: ${query.get('error')}`), { room: saved.room });
  try {
    await requestToken({ grant_type: 'authorization_code', code: query.get('code'), redirect_uri: redirectUri(),
      client_id: getClientId(), code_verifier: saved.verifier });
  } catch (error) { throw Object.assign(error, { room: saved.room }); }
  return saved.room;
}

export function logout() {
  sp.player?.disconnect();
  store.remove('sp:token');
  Object.assign(sp, { token: null, player: null, deviceId: null, track: null, status: '', error: false });
}

async function requestToken(params) {
  const response = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', body: new URLSearchParams(params) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || `HTTP ${response.status}`);
  sp.token = { access: data.access_token, refresh: data.refresh_token || sp.token?.refresh, expires: Date.now() + data.expires_in * 1000 };
  store.set('sp:token', JSON.stringify(sp.token));
}

async function accessToken() {
  if (!sp.token) throw new Error('Not logged in to Spotify');
  if (Date.now() > sp.token.expires - 60000) {
    await requestToken({ grant_type: 'refresh_token', refresh_token: sp.token.refresh, client_id: getClientId() });
  }
  return sp.token.access;
}

function loadSdk() {
  if (window.Spotify) return Promise.resolve();
  return new Promise((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = resolve;
    const script = document.createElement('script');
    script.src = 'https://sdk.scdn.co/spotify-player.js';
    script.onerror = () => reject(new Error('Could not load the Spotify player'));
    document.head.appendChild(script);
  });
}

let starting = null;
export function startPlayer() {
  if (!sp.token || sp.player) return;
  starting ??= (async () => {
    say('Starting the Spotify player in this tab…');
    await loadSdk();
    const player = new window.Spotify.Player({ name: 'SurroundSound host', volume: 0.9,
      getOAuthToken: (give) => accessToken().then(give, (error) => say(error.message, true)) });
    player.addListener('ready', ({ device_id }) => { sp.deviceId = device_id; say('Spotify player ready.'); });
    player.addListener('not_ready', () => { sp.deviceId = null; say('Spotify player went offline.', true); });
    for (const kind of ['initialization_error', 'authentication_error', 'account_error', 'playback_error']) {
      player.addListener(kind, ({ message }) => say(`${message}${kind === 'account_error' ? ' (the player needs Spotify Premium)' : ''}`, true));
    }
    player.addListener('player_state_changed', (state) => {
      const track = state?.track_window?.current_track;
      sp.track = track ? { name: track.name, artist: track.artists.map((a) => a.name).join(', '), paused: state.paused } : null;
    });
    sp.player = player;
    if (!(await player.connect())) say('The Spotify player could not connect.', true);
  })().catch((error) => say(error.message, true)).finally(() => { starting = null; });
}

// An open.spotify.com link or a spotify: URI. Call inside a click.
export async function playLink(text) {
  if (!sp.player || !sp.deviceId) throw new Error('Wait for "Spotify player ready".');
  const match = text.match(/open\.spotify\.com\/(?:intl-[\w-]+\/)?(track|album|playlist|episode)\/([A-Za-z0-9]+)/)
    || text.match(/^spotify:(track|album|playlist|episode):([A-Za-z0-9]+)$/);
  if (!match) throw new Error('Paste a Spotify track, album or playlist link.');
  const uri = `spotify:${match[1]}:${match[2]}`;
  sp.player.activateElement(); // inside the click: lets the browser start audio
  const response = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(sp.deviceId)}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(['track', 'episode'].includes(match[1]) ? { uris: [uri] } : { context_uri: uri }),
  });
  if (!response.ok) throw new Error(`Spotify: ${(await response.json().catch(() => ({}))).error?.message || response.status}`);
}
export const togglePlay = () => sp.player?.togglePlay();
export const nextTrack = () => sp.player?.nextTrack();
