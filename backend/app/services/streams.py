"""Live-stream audio relay (ported from phone-ranging backend/server/app.js).

The host captures a browser tab and posts short chunks of raw int16 PCM. Phones fetch
them and play sample n at playback.startAt + n / sampleRate, so they all stay together.

Audio lives in memory only, for KEEP_S seconds. It is never written to the database or disk.
This needs ONE server process: a second worker would not see the first one's chunks.
"""
import struct
from threading import Lock

KEEP_S = 20
MAX_CHUNK_BYTES = 4_000_000
_streams = {}  # room code -> {id, token, sampleRate, frameBytes, chunks: [(index, frames, data)]}
_lock = Lock()

def open_stream(code, playback_id, host_token, sample_rate, channels=2):
    with _lock:
        _streams[code] = {"id": playback_id, "token": host_token, "sampleRate": sample_rate,
                          "frameBytes": 2 * channels, "chunks": []}

def close_stream(code):
    with _lock:
        _streams.pop(code, None)

def add_chunk(code, playback_id, host_token, index, data):
    """Returns the number of frames stored, or an (HTTP status, message) pair."""
    with _lock:
        stream = _streams.get(code)
        if not stream or stream["id"] != playback_id:
            return 409, "That stream has stopped"
        if host_token != stream["token"]:
            return 403, "Only the host can do that"
        frames = len(data) // stream["frameBytes"]
        if not frames:
            return 400, "Need raw int16 PCM bytes"
        oldest = index + frames - KEEP_S * stream["sampleRate"]
        chunks = [c for c in stream["chunks"] if c[0] + c[1] > oldest]
        chunks.append((index, frames, data[: frames * stream["frameBytes"]]))
        stream["chunks"] = chunks
        return frames

def newest(code, playback_id):
    """Sample index just past the newest chunk the host has sent, or None."""
    with _lock:
        stream = _streams.get(code)
        if not stream or stream["id"] != playback_id or not stream["chunks"]:
            return None
        return max(index + frames for index, frames, _ in stream["chunks"])

def chunks_from(code, playback_id, start):
    """Every chunk from sample `start` on, as little-endian records
    [uint32 index][uint32 frames][int16 x frames x channels]. None if there is no such stream."""
    with _lock:
        stream = _streams.get(code)
        if not stream or stream["id"] != playback_id:
            return None
        chunks = sorted((c for c in stream["chunks"] if c[0] + c[1] > start), key=lambda c: c[0])
    return b"".join(struct.pack("<II", index, frames) + data for index, frames, data in chunks)
