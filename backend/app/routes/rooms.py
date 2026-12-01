"""Rooms, devices, the room's track, synced playback, live streams and the host's mixer.

Sync idea: phones learn the server clock from GET /time, and the host's play command
names a server time ~2 s ahead. Every phone schedules the track for that moment.

A live stream (the host's captured browser tab, e.g. Spotify) works the same way: sample n
plays at startAt + n / sampleRate. Its audio passes through services/streams.py and never
touches the database.

Calibration (services/calibration.py): the host starts a round, phones beep and record, each
reports what it heard, and the server turns that into a map of the room.

Collections: rooms {_id: code, hostToken, playback, party, mix, trackName, calibration, placements, view}
             devices {_id, room, name, joinIndex, lastSeen, offsetMs, rttMs, mic, identify, + Mix fields}
             tracks {_id: code, name, type, data}
"""
import secrets
import time
from typing import Literal
from threading import Lock
import numpy as np
from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel, Field
from app.services import beeps, calibration, fielddata, streams
from app.services.database import get_database

router = APIRouter(tags=["rooms"])
START_DELAY_MS = 2000  # time for every phone to hear about a play command before it starts
ONLINE_MS = 5000       # a device that has not pinged for this long shows as offline

def now_ms():
    return time.time() * 1000

def find_room(code):
    """A room with defaults for fields it was saved without (rooms from older versions)."""
    room = get_database().rooms.find_one({"_id": code})
    if room:
        room = {"playback": None, "trackName": None, "calibration": None, "placements": {}} | room
        room["party"] = NewRoom().model_dump() | room.get("party", {})
        room["mix"] = RoomMix().model_dump() | room.get("mix", {})
        room["view"] = View().model_dump() | room.get("view", {})
    return room

def get_room(code, host_token=None):
    room = find_room(code)
    if not room:
        raise HTTPException(404, "No room with that code")
    if host_token is not None and not secrets.compare_digest(host_token, room["hostToken"]):
        raise HTTPException(403, "Only the host can do that")
    return room

_solving = Lock()

def music_during(code):
    """What was playing while the phones beeped (phones turn it down to 30%), for the field data."""
    playback = find_room(code)["playback"]
    return {"track": playback["track"], "ducked": 0.3} if playback else None

def finish_calibration(code, force=False):
    """Solve once every phone has reported, or once the deadline has passed."""
    with _solving:
        room = find_room(code)
        cal = room.get("calibration")
        if not cal or cal["status"] != "listening":
            return room
        if not force and len(cal["reports"]) < len(cal["slots"]) and now_ms() < cal["deadline"]:
            return room
        result = calibration.solve(cal)
        fielddata.save_result(code, cal, result, music_during(code))
        change = {"calibration.status": "failed" if result["error"] else "done", "calibration.result": result}
        if result["placements"]:
            change["placements"] = result["placements"]  # a new map replaces the old: new coordinates
            change["timing"] = result.get("timing") or {}  # each phone's measured playback error
        get_database().rooms.update_one({"_id": code}, {"$set": change})
        return find_room(code)

def room_state(room):
    room = finish_calibration(room["_id"])
    devices = sorted(get_database().devices.find({"room": room["_id"]}), key=lambda d: d["joinIndex"])
    spread = len(devices) > 1 and room["party"]["mode"] != "mono"
    view = room.get("view") or {"rotateDeg": 0, "flip": False}
    placed = calibration.orient(room.get("placements") or {}, view)
    pan = calibration.pans(placed) if spread else {}
    sync = calibration.sync_ms(room.get("timing") or {}, placed)  # player.js shifts the music by this
    for d in devices:
        d["id"] = d.pop("_id")
        d["online"] = now_ms() - d["lastSeen"] < ONLINE_MS
        # Until calibration places a phone, "auto" alternates left, right in join order.
        # One phone alone plays both.
        d["auto"] = ("left", "right")[d["joinIndex"] % 2] if spread else "center"
        d["placed"] = placed.get(d["id"])
        d["pan"] = pan.get(d["id"])
        d["syncMs"] = sync.get(d["id"])
    cal = room.get("calibration")
    if cal:
        cal = {k: v for k, v in cal.items() if k != "reports"} | {"reported": list(cal["reports"])}
    playback = room["playback"]
    if playback and playback["track"] == "stream":
        # Seconds of live audio the phones could still have in hand. Shrinking = the host's
        # capture is falling behind the clock.
        sent = streams.newest(room["_id"], playback["id"])
        lead = None if sent is None else (playback["startAt"] + 1000 * sent / playback["sampleRate"] - now_ms()) / 1000
        playback = playback | {"leadS": lead}
    return {"code": room["_id"], "party": room["party"], "playback": playback,
            "mix": room["mix"], "track": room["trackName"], "devices": devices,
            "calibration": cal, "view": view}

class NewRoom(BaseModel):
    name: str = Field("Party", max_length=60)
    mode: Literal["surround", "mono"] = "surround"
    maxPhones: int = Field(20, ge=1, le=100)

class Join(BaseModel):
    name: str = Field(max_length=40)
    id: str | None = None  # a phone that reloaded its page sends its old id to keep its place

class Ping(BaseModel):
    offsetMs: float  # server clock minus this phone's clock
    rttMs: float     # round trip of the best clock sample; the offset is good to about half of this
    bufferS: float | None = None  # live stream: seconds of audio waiting on the phone
    late: int | None = None       # live stream: chunks that arrived too late to play
    mic: Literal["ok", "off", "blocked", "insecure"] | None = None  # can this phone record for calibration

class Play(BaseModel):
    track: Literal["clicks", "upload", "stream"]  # clicks = test beat the phones generate themselves
    sampleRate: int = Field(48000, ge=8000, le=96000)       # stream only
    leadMs: int = Field(START_DELAY_MS, ge=1500, le=20000)  # stream: how far ahead chunks are sent

class Mix(BaseModel):
    """One phone's strip on the host's mixer."""
    volume: float = Field(1.0, ge=0, le=1.5)
    muted: bool = False
    solo: bool = False
    channel: Literal["auto", "both", "left", "right", "custom"] = "auto"
    left: float = Field(0.7071, ge=0, le=1.5)   # custom only
    right: float = Field(0.7071, ge=0, le=1.5)  # custom only
    delayMs: float = Field(0, ge=-150, le=150)  # nudge a phone that sounds early or late

class RoomMix(BaseModel):
    """The part of the mixer every phone shares."""
    master: float = Field(1.0, ge=0, le=4)
    limiter: bool = True
    bassDb: float = Field(0, ge=-12, le=12)
    trebleDb: float = Field(0, ge=-12, le=12)
    width: float = Field(1, ge=0, le=2)     # 0 = same on every phone, 1 = full left/right
    balance: float = Field(0, ge=-1, le=1)

class View(BaseModel):
    """How the host turned the map: distances alone can't tell left from right."""
    rotateDeg: float = Field(0, ge=-360, le=360)
    flip: bool = False

class Report(BaseModel):
    """What one phone heard during calibration (detectArrivals.js on the phone)."""
    ok: bool
    error: str | None = Field(None, max_length=200)
    gaps: dict[str, dict[str, float | bool | str | None]] = {}  # other id -> {gap, snrDb, ...}
    ownSnrDb: float | None = None

@router.get("/time")
def server_time():
    return {"serverTime": now_ms()}

@router.post("/rooms")
def create_room(body: NewRoom | None = None):
    party = (body or NewRoom()).model_dump()
    code = f"{secrets.randbelow(10**6):06d}"
    while find_room(code):
        code = f"{secrets.randbelow(10**6):06d}"
    room = {"_id": code, "hostToken": secrets.token_urlsafe(16), "playback": None, "party": party,
            "mix": RoomMix().model_dump(), "trackName": None,
            "calibration": None, "placements": {}, "view": View().model_dump()}
    get_database().rooms.insert_one(room)
    return {"code": code, "hostToken": room["hostToken"]}

@router.get("/rooms/{code}")
def read_room(code: str):
    return room_state(get_room(code))

@router.post("/rooms/{code}/devices")
def join_room(code: str, body: Join):
    room = get_room(code)
    devices = get_database().devices
    if body.id and devices.find_one({"_id": body.id, "room": code}):
        devices.update_one({"_id": body.id}, {"$set": {"name": body.name, "lastSeen": now_ms()}})
        return {"id": body.id}
    online = devices.count_documents({"room": code, "lastSeen": {"$gt": now_ms() - ONLINE_MS}})
    if online >= room["party"]["maxPhones"]:
        raise HTTPException(409, "This party is full")
    device = {"_id": secrets.token_urlsafe(8), "room": code, "name": body.name, "lastSeen": now_ms(),
              "joinIndex": devices.count_documents({"room": code}),
              "offsetMs": None, "rttMs": None, "mic": None, "identify": 0, **Mix().model_dump()}
    devices.insert_one(device)
    return {"id": device["_id"]}

@router.post("/rooms/{code}/devices/{device_id}/ping")
def ping(code: str, device_id: str, body: Ping):
    room = get_room(code)
    found = get_database().devices.update_one({"_id": device_id, "room": code},
                                              {"$set": {"lastSeen": now_ms(), **body.model_dump()}})
    if not found.matched_count:
        raise HTTPException(404, "Device not in this room")
    return room_state(room)

@router.patch("/rooms/{code}/devices/{device_id}")
def mix_device(code: str, device_id: str, body: Mix, x_host_token: str = Header()):
    get_room(code, x_host_token)
    change = body.model_dump(exclude_unset=True)  # only what the host sent
    if change:
        get_database().devices.update_one({"_id": device_id, "room": code}, {"$set": change})
    return change

@router.post("/rooms/{code}/devices/{device_id}/identify")
def identify_device(code: str, device_id: str, x_host_token: str = Header()):
    """Make one phone beep and flash so people can tell which is which."""
    get_room(code, x_host_token)
    get_database().devices.update_one({"_id": device_id, "room": code}, {"$inc": {"identify": 1}})
    return {"ok": True}

@router.patch("/rooms/{code}/mix")
def mix_room(code: str, body: RoomMix, x_host_token: str = Header()):
    get_room(code, x_host_token)
    change = {f"mix.{k}": v for k, v in body.model_dump(exclude_unset=True).items()}
    if change:
        get_database().rooms.update_one({"_id": code}, {"$set": change})
    return get_room(code)["mix"]

@router.put("/rooms/{code}/track")
async def upload_track(code: str, request: Request, name: str, x_host_token: str = Header()):
    get_room(code, x_host_token)
    data = await request.body()
    if len(data) > 15_000_000:  # a MongoDB document holds at most 16 MB
        raise HTTPException(413, "Track must be under 15 MB")
    track = {"name": name, "type": request.headers.get("content-type", "audio/mpeg"), "data": data}
    get_database().tracks.replace_one({"_id": code}, track, upsert=True)
    get_database().rooms.update_one({"_id": code}, {"$set": {"trackName": name}})
    return {"name": name, "bytes": len(data)}

@router.get("/rooms/{code}/track")
def download_track(code: str):
    track = get_database().tracks.find_one({"_id": code})
    if not track:
        raise HTTPException(404, "No track uploaded")
    return Response(bytes(track["data"]), media_type=track["type"])

@router.post("/rooms/{code}/play")
def play(code: str, body: Play, x_host_token: str = Header()):
    room = get_room(code, x_host_token)
    if body.track == "upload" and not room["trackName"]:
        raise HTTPException(400, "Upload a track first")
    streams.close_stream(code)
    playback = {"id": secrets.token_urlsafe(6), "track": body.track, "startAt": now_ms() + body.leadMs}
    if body.track == "stream":
        playback["sampleRate"] = body.sampleRate
        streams.open_stream(code, playback["id"], x_host_token, body.sampleRate)
    get_database().rooms.update_one({"_id": code}, {"$set": {"playback": playback}})
    return playback

@router.post("/rooms/{code}/stop")
def stop(code: str, x_host_token: str = Header()):
    get_room(code, x_host_token)
    streams.close_stream(code)
    get_database().rooms.update_one({"_id": code}, {"$set": {"playback": None}})
    return {"playback": None}

@router.post("/rooms/{code}/calibrate")
def calibrate(code: str, x_host_token: str = Header()):
    """Start a calibration round with every online phone that can record.
    Music keeps playing; phones turn it down while they beep (player.js)."""
    get_room(code, x_host_token)
    ready = [d["_id"] for d in sorted(get_database().devices.find({"room": code}), key=lambda d: d["joinIndex"])
             if now_ms() - d["lastSeen"] < ONLINE_MS and d.get("mic") == "ok"]
    if len(ready) < 2:
        raise HTTPException(400, "Need 2 phones with mics on")
    cal = calibration.schedule(ready, now_ms(), secrets.token_urlsafe(6))
    get_database().rooms.update_one({"_id": code}, {"$set": {"calibration": cal}})
    return cal

def open_calibration(code, cal_id, device_id):
    cal = get_room(code).get("calibration")
    if not cal or cal["id"] != cal_id or cal["status"] != "listening":
        raise HTTPException(409, "That calibration is over")
    if device_id not in cal["slots"]:
        raise HTTPException(400, "Phone not in this calibration")
    return cal

def save_report(code, cal_id, device_id, report):
    get_database().rooms.update_one({"_id": code, "calibration.id": cal_id},
                                    {"$set": {f"calibration.reports.{device_id}": report}})
    finish_calibration(code)

@router.post("/rooms/{code}/calibration/{cal_id}/audio/{device_id}")
async def calibration_audio(code: str, cal_id: str, device_id: str, request: Request,
                            sampleRate: int, expectedOwnIndex: float | None = None):
    """Phone -> server: its calibration recording as mono int16 PCM. The beep finder runs here."""
    cal = open_calibration(code, cal_id, device_id)
    data = await request.body()
    if len(data) > 8_000_000:
        raise HTTPException(413, "Recording too long")
    if not 8000 <= sampleRate <= 96000:
        raise HTTPException(400, "Odd sample rate")
    samples = np.frombuffer(data[: len(data) // 2 * 2], dtype="<i2").astype(np.float64) / 32768
    report = beeps.detect(samples, sampleRate, device_id, cal["slots"], cal["slotSeconds"], cal["chirp"], expectedOwnIndex)
    fielddata.save_recording(code, cal, device_id, samples, sampleRate, expectedOwnIndex, music_during(code))
    save_report(code, cal_id, device_id, report)
    return {"ok": report["ok"], "heard": len(report["gaps"]), "error": report.get("error")}

@router.post("/rooms/{code}/calibration/{cal_id}/report/{device_id}")
def report(code: str, cal_id: str, device_id: str, body: Report):
    """A phone that could not record says so (or a client that found the beeps itself)."""
    open_calibration(code, cal_id, device_id)
    save_report(code, cal_id, device_id, body.model_dump())
    return {"ok": True}

@router.post("/rooms/{code}/calibration/finish")
def finish_now(code: str, x_host_token: str = Header()):
    """Host: stop waiting for missing phones and draw the map from the rest."""
    get_room(code, x_host_token)
    finish_calibration(code, force=True)
    return {"ok": True}

@router.patch("/rooms/{code}/view")
def turn_map(code: str, body: View, x_host_token: str = Header()):
    get_room(code, x_host_token)
    get_database().rooms.update_one({"_id": code}, {"$set": {"view": body.model_dump()}})
    return body

@router.post("/rooms/{code}/stream/{playback_id}/{index}")
async def send_chunk(code: str, playback_id: str, index: int, request: Request, x_host_token: str = Header()):
    """Host -> server: interleaved stereo int16 PCM whose first frame is sample `index` of the stream."""
    data = await request.body()
    if len(data) > streams.MAX_CHUNK_BYTES:
        raise HTTPException(413, "Chunk too big")
    stored = streams.add_chunk(code, playback_id, x_host_token, index, data)
    if isinstance(stored, tuple):
        raise HTTPException(*stored)
    return {"stored": stored}

@router.get("/rooms/{code}/stream/{playback_id}/from/{start}")
async def get_chunks(code: str, playback_id: str, start: int):
    """Server -> phone: every chunk from sample `start` on (format in services/streams.py)."""
    data = streams.chunks_from(code, playback_id, start)
    if data is None:
        raise HTTPException(404, "No such stream")
    return Response(data, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})
