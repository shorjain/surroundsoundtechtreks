# Roomfull (SurroundSound)
Every phone in the room becomes a speaker. The host runs the party from a computer; guests join on
their phones with a code, play the music in sync, and each plays its own side of the room once a
quick beep calibration has mapped where every phone is.

![The host's room screen: four phones on the map, the party code, calibration and the mixer bar](docs/screenshots/host-3-room.png)

## How it works
- **Host (a computer):** `/login` → `/admin` → `/create` → `/room/CODE`. The room is one screen
  (`frontend/src/pages/Room.jsx`):
  - **Map** in the middle (`components/PhoneMap.jsx`): each phone where calibration placed it,
    pulsing with how loud it plays. Phones not mapped yet wait under it.
  - **InviteTab** (top left, `components/room/InviteTab.jsx`): party code and QR. Point at it and the
    QR grows big enough to scan across the room. The stamp says whether phones get https.
  - **Calibration** (top right, `components/room/Calibration.jsx`): start it, see who's mapped and
    why someone isn't, turn or mirror the map to match the room.
  - **SoundControl** (bottom, `components/room/SoundControl.jsx`): a mixing desk that rests as a thin
    bar. Play a shared browser tab (Spotify, YouTube), a file, or test clicks; a strip per phone;
    master volume, bass/treble, width, balance, limiter.
- **Guests (phones):** `/` → `/join`: party code, nickname, lobby. Then the music fills the screen as
  live waves, with a read-only view of the phone's mix and a minimap (`pages/Join.jsx`).
- **Sync:** phones learn the server clock and play every sample at the same server time
  (`services/player.js`). A shared tab is captured in the host's browser and relayed in 0.2 s chunks
  through the backend's memory (`backend/app/services/streams.py`).
- **Calibration:** each phone beeps in turn while all of them record, with the music turned down,
  not off. The backend finds the beeps with the BeepNet model from phone-ranging plus
  matched-filter rules (`backend/app/services/beeps.py`, `app/models_ml/beepnet.onnx`), turns the
  timings into distances and a map (`backend/phone_ranging`), and works out how early or late each
  phone really sounds so they can be shifted into step (`app/services/calibration.py`).

| Host | Phone |
| --- | --- |
| ![Mixer open](docs/screenshots/host-6-mixer.png) | ![Phone playing](docs/screenshots/phone-3-playing.png) |

More screenshots: [`docs/screenshots/`](docs/screenshots).

## Run locally
You need Node.js 22.12+, Python 3.12 and Git. Use two terminals.

Backend:
```sh
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1        # Mac/Linux: source .venv/bin/activate
pip install -r requirements.txt
Copy-Item .env.example .env       # Mac/Linux: cp .env.example .env
uvicorn app.main:app --port 8000
```
Leave `--reload` off during a party: without `MONGODB_URI` the rooms live in memory, and every
restart ends them. Run one backend process: live audio is relayed from its memory.

Frontend:
```sh
cd frontend
npm ci
npm run dev
```
The host opens **http://127.0.0.1:5173** (Spotify sign-in refuses `localhost`). API docs:
http://localhost:8000/docs.

## Phones need https: the tunnel
Phones only allow the mic (needed for calibration) on https pages, and a phone's `localhost` is the
phone. So `npm run dev` opens a free Cloudflare quick tunnel by itself and the QR code uses it.

1. Install cloudflared once: `winget install Cloudflare.cloudflared` (Mac: `brew install cloudflared`).
2. Restart `npm run dev`. After a few seconds it prints `➜  Phones:  https://….trycloudflare.com`.
3. That's it: the QR code and invite link already use that address, and a phone that opens the
   plain http address is sent to the https one.

![The QR magnified, with the HTTPS stamp and the tunnel link](docs/screenshots/host-4-invite-hover.png)

The stamp under the party code:
- **HTTPS**: phones can turn the mic on and calibrate.
- **SECURING…**: cloudflared is still starting.
- **NO MICS**: cloudflared wasn't found. Music still plays over Wi-Fi, but phones can't calibrate.

Good to know:
- The address changes every time `npm run dev` restarts, so re-scan the QR.
- Phone → tunnel → Vite (5173) → `/api` proxy → backend (8000). The backend must run on this computer.
- `TUNNEL=off` skips the tunnel (the QR then uses this computer's Wi-Fi address).
- With your own https address (a deploy, ngrok), set `VITE_PUBLIC_URL` and the tunnel stays off.
- cloudflared somewhere unusual? Set `CLOUDFLARED` to its path.

## Running a party
1. Log in, **Create party room**, open the room.
2. Guests scan the QR, enter a name, and allow the mic when asked.
3. Press **Start calibration** (needs two phones with mics on). Turn or mirror the map until left and
   right match the room.
4. Point at the bottom bar to open the mixer. Pick **Tab** → **Share a tab** (desktop Chrome or Edge;
   tick "share tab audio"), or a file, or clicks, and press play.

Spotify's developer policy does not allow playing one stream to several listeners, so keep Spotify
to private demos; uploaded files are the alternative.

## Configuration
- `frontend/.env`: `VITE_API_URL` is the API address the browser uses (empty in development: Vite
  proxies `/api`). `VITE_PUBLIC_URL` overrides the address in the QR code. `VITE_SPOTIFY_CLIENT_ID`
  is optional. `VITE_` values are public; never put secrets there.
- `backend/.env`: `CORS_ORIGINS` (JSON array), `MONGODB_URI` / `MONGODB_DB` (optional; in-memory
  without them). `SAVE_CALIBRATIONS=true` keeps each calibration's recordings in
  `CALIBRATION_DIR` (default `backend/data/calibrations`, git-ignored) in phone-ranging's field-data
  format, to fine-tune the beep model on real rooms (steps in `app/services/fielddata.py`).

## Tests
```sh
cd backend
pip install -r requirements-dev.txt
pytest
```
15 tests, including calibration over loud music with the real model. Frontend: `npm run build` in
`frontend/`. `/model-testing` shows how the beep model was evaluated.

## Repository layout
```text
frontend/src/pages/            Home, Join (phones), Login, AdminSpace, CreateRoom, Room (host)
frontend/src/components/room/  InviteTab, Calibration, SoundControl (parts of the Room page)
frontend/src/components/       PhoneMap, desk (faders, knobs, meters), GuestPanels, ui
frontend/src/services/         player, capture, monitor, mixer, calibrate, sync, publicUrl, api
frontend/vite.config.js        dev server, /api proxy, Cloudflare tunnel
backend/app/routes/            rooms (rooms, devices, playback, streams, calibration), network, health
backend/app/services/          streams, beeps, calibration, fielddata, database
backend/phone_ranging/         ranging + map solver, vendored from the phone-ranging repo
ml/                            separate PyTorch research environment
docs/                          architecture notes and screenshots
```

## Deploy on Render
Create a Blueprint from this repo using `render.yaml`, and review plans and costs first. Supply:
- Backend `CORS_ORIGINS`: `["https://YOUR-FRONTEND.onrender.com"]`
- Backend `MONGODB_URI`: your Atlas connection string.
- Frontend `VITE_API_URL`: `https://YOUR-API.onrender.com`

Vite embeds `VITE_API_URL` at build time, so redeploy the frontend after setting it. A deployed site
is already https, so it needs no tunnel. Live audio is relayed in the backend's memory: run a single
instance.

## Working together
See [CONTRIBUTING.md](CONTRIBUTING.md): branch from `main`, keep changes focused, open a pull
request and ask a teammate to review.
