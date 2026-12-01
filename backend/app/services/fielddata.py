"""Calibration recordings kept in phone-ranging's field-data format, to fine-tune its beep finder.

Off unless SAVE_CALIBRATIONS=true (they're a few seconds of room audio per phone). Layout, exactly
what phone-ranging's tools read (backend/server/app.js storage, audio_dataset/realbeeps.py):

    <CALIBRATION_DIR>/<room>-<calibration id>/round1/<phone>.wav    float32 mono, 44-byte header
                                                     /<phone>.json   sampleRate, phone, schedule, meta
                                                     /result.json    detections[phone].heard[other].index

Fine-tune: copy the folders into phone-ranging/data/, then in phone-ranging/backend/py
    python -m phone_ranging.audio_dataset.realbeeps --min-snr 25
    python -m phone_ranging.model.train --init ../../runs/v2-recolor/last.pt --name v3-real --real-beeps 0.3 --onnx
(a GPU and the v2-recolor checkpoint are needed), then copy the exported model.onnx over
backend/app/models_ml/beepnet.onnx.
"""
import json
import re
import struct
from pathlib import Path
import numpy as np
from app.core.config import settings

SAFE = re.compile(r"[^A-Za-z0-9_-]")


def _folder(code, cal):
    root = Path(settings.calibration_dir)
    if not root.is_absolute():
        root = Path(__file__).resolve().parents[2] / root
    return root / SAFE.sub("_", f"{code}-{cal['id']}")[:40] / "round1"


def _schedule(cal, music):
    return {"startAt": cal["startAt"], "leadInS": cal["leadInS"], "slotSeconds": cal["slotSeconds"],
            "recordSeconds": cal["recordSeconds"], "chirp": cal["chirp"], "slots": cal["slots"], "seed": 0,
            "music": music, "impostors": []}


def wav_float32(samples, rate):
    data = np.asarray(samples, dtype="<f4").tobytes()
    return (b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " +
            struct.pack("<IHHIIHH", 16, 3, 1, rate, rate * 4, 4, 32) + b"data" + struct.pack("<I", len(data)) + data)


def save_recording(code, cal, phone, samples, rate, expected_own, music, meta=None):
    if not settings.save_calibrations:
        return
    folder = _folder(code, cal)
    folder.mkdir(parents=True, exist_ok=True)
    pid = SAFE.sub("_", phone)[:40]
    (folder / f"{pid}.wav").write_bytes(wav_float32(samples, rate))
    (folder / f"{pid}.json").write_text(json.dumps({
        "sampleRate": rate, "labels": {"source": "roomfull"},
        "phone": {"id": pid, "slot": cal["slots"][phone], "model": "phone", "selfDistance": 0},
        "schedule": _schedule(cal, music),
        "meta": {"expectedOwnIndex": expected_own, **(meta or {})},
    }))


def save_result(code, cal, result, music):
    if not settings.save_calibrations:
        return
    folder = _folder(code, cal)
    if not folder.exists():
        return
    reports = cal.get("reports") or {}
    detections = {SAFE.sub("_", p)[:40]: {"ownIndex": r.get("ownIndex"), "ownSnrDb": r.get("ownSnrDb"),
                                          "heard": {SAFE.sub("_", o)[:40]: h for o, h in (r.get("heard") or {}).items()}}
                  for p, r in reports.items() if r.get("ok")}
    (folder / "result.json").write_text(json.dumps({
        "labels": {"source": "roomfull"}, "schedule": _schedule(cal, music),
        "phones": [{"id": SAFE.sub("_", p)[:40], "slot": s, "model": "phone", "selfDistance": 0} for p, s in cal["slots"].items()],
        "result": {"detections": detections, "placements": result.get("placements"), "timingMs": result.get("timing"),
                   "error": result.get("error")},
    }, default=float))
