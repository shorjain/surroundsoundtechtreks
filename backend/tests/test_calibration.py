import math
from fastapi.testclient import TestClient
from app.main import app

api = TestClient(app)
C = 331.3 * math.sqrt(1 + 20 / 273.15)  # speed of sound at 20 C, as the solver assumes

def make_party(names):
    room = api.post("/api/rooms", json={"name": "Test", "mode": "surround"}).json()
    code, host = room["code"], {"X-Host-Token": room["hostToken"]}
    ids = []
    for name in names:
        phone = api.post(f"/api/rooms/{code}/devices", json={"name": name}).json()["id"]
        api.post(f"/api/rooms/{code}/devices/{phone}/ping", json={"offsetMs": 0, "rttMs": 10, "mic": "ok"})
        ids.append(phone)
    return code, host, ids

def heard(ids, spots, slot_s=0.5, beep_slop=(0.0, 0.013, -0.02, 0.007)):
    """Local gaps each phone would measure: other beep's arrival minus its own beep's."""
    reports = {}
    for i, a in enumerate(ids):
        gaps = {}
        for j, b in enumerate(ids):
            if a != b:
                travel = math.dist(spots[a], spots[b]) / C
                gaps[b] = {"gap": (j - i) * slot_s + beep_slop[j] - beep_slop[i] + travel, "snrDb": 30}
        reports[a] = {"ok": True, "gaps": gaps, "ownSnrDb": 40}
    return reports

def test_calibration_places_phones_and_pans_them():
    code, host, ids = make_party(["Ana", "Ben", "Cy", "Dee"])
    spots = dict(zip(ids, [(0, 0), (3, 0), (3, 2), (0, 2)]))
    cal = api.post(f"/api/rooms/{code}/calibrate", headers=host).json()
    assert set(cal["slots"]) == set(ids)

    for phone, body in heard(ids, spots).items():
        assert api.post(f"/api/rooms/{code}/calibration/{cal['id']}/report/{phone}", json=body).status_code == 200

    state = api.get(f"/api/rooms/{code}").json()
    assert state["calibration"]["status"] == "done"
    placed = {d["id"]: d["placed"] for d in state["devices"]}
    for a in ids:
        for b in ids:  # the map keeps every distance, whatever way it is turned
            got = math.dist((placed[a]["x"], placed[a]["y"]), (placed[b]["x"], placed[b]["y"]))
            assert abs(got - math.dist(spots[a], spots[b])) < 0.02

    # Each phone's beep left its speaker this late (heard()'s beep_slop); the music is shifted to
    # cancel it, plus a few ms so farther phones' sound reaches the middle together.
    slop = dict(zip(ids, (0.0, 13.0, -20.0, 7.0)))
    mean = sum(slop.values()) / 4
    far = {d["id"]: math.hypot(d["placed"]["x"], d["placed"]["y"]) for d in state["devices"]}
    mean_far = sum(far.values()) / 4
    for d in state["devices"]:
        want = -(slop[d["id"]] - mean) - (far[d["id"]] - mean_far) / 343 * 1000
        assert abs(d["syncMs"] - want) < 0.5, (d["syncMs"], want)

    pans = {d["id"]: d["pan"] for d in state["devices"]}
    api.patch(f"/api/rooms/{code}/view", json={"rotateDeg": 0, "flip": True}, headers=host)
    flipped = {d["id"]: d["pan"] for d in api.get(f"/api/rooms/{code}").json()["devices"]}
    assert all(abs(flipped[d] + pans[d]) < 1e-9 for d in ids)  # mirroring swaps left and right
    assert min(pans.values()) == -1 and max(pans.values()) == 1

def test_missing_phone_is_left_unplaced_after_finish():
    code, host, ids = make_party(["Ana", "Ben", "Cy"])
    spots = dict(zip(ids, [(0, 0), (2, 0), (1, 1.5)]))
    cal = api.post(f"/api/rooms/{code}/calibrate", headers=host).json()
    reports = heard(ids, spots)
    for phone in ids[:2]:
        api.post(f"/api/rooms/{code}/calibration/{cal['id']}/report/{phone}", json=reports[phone])
    assert api.get(f"/api/rooms/{code}").json()["calibration"]["status"] == "listening"

    api.post(f"/api/rooms/{code}/calibration/finish", headers=host)
    state = api.get(f"/api/rooms/{code}").json()
    assert state["calibration"]["result"]["unplaced"] == {ids[2]: "No report"}
    assert [d["placed"] is not None for d in state["devices"]] == [True, True, False]

def record(ids, spots, cal, noise_rms, rng):
    """What each phone's mic would capture: every beep, delayed by distance, over loud 'music'."""
    import numpy as np
    from app.services.beeps import RATE, chirp
    slop = {d: rng.uniform(-0.02, 0.02) for d in ids}          # speaker latency differs per phone
    rec_start = {d: rng.uniform(0, 0.05) for d in ids}        # each phone starts recording on its own
    n = int(cal["recordSeconds"] * RATE)
    t = np.arange(n) / RATE
    out = {}
    for i in ids:
        x = rng.normal(0, noise_rms, n)
        for f in (220, 330, 440, 3000, 4500):                # music-ish tones, some inside the chirp band
            x += noise_rms * np.sin(2 * np.pi * f * t + rng.uniform(0, 6))
        for j in ids:
            beep_at = cal["leadInS"] + cal["slots"][j] * cal["slotSeconds"] + slop[j]
            dist = 0.02 if i == j else math.dist(spots[i], spots[j])
            at = (beep_at + dist / C - rec_start[i]) * RATE
            k = int(at)
            c = chirp(delay=(at - k) / RATE, n=482)
            x[k: k + len(c)] += (1.0 if i == j else 0.25 / dist) * c[: n - k]
        expected = (cal["leadInS"] + cal["slots"][i] * cal["slotSeconds"] - rec_start[i]) * RATE
        out[i] = ((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes(), expected)
    return out

def test_beep_finder_maps_phones_over_loud_music():
    import numpy as np
    code, host, ids = make_party(["Ana", "Ben", "Cy", "Dee"])
    spots = dict(zip(ids, [(0, 0), (4, 0.5), (3.5, 3), (0.5, 2.5)]))
    cal = api.post(f"/api/rooms/{code}/calibrate", headers=host).json()
    for phone, (pcm, expected) in record(ids, spots, cal, 0.04, np.random.default_rng(3)).items():
        r = api.post(f"/api/rooms/{code}/calibration/{cal['id']}/audio/{phone}?sampleRate=48000&expectedOwnIndex={expected}",
                     content=pcm).json()
        assert r["ok"] and r["heard"] == 3, r

    state = api.get(f"/api/rooms/{code}").json()
    assert state["calibration"]["status"] == "done"
    placed = {d["id"]: d["placed"] for d in state["devices"]}
    for a in ids:
        for b in ids:
            got = math.dist((placed[a]["x"], placed[a]["y"]), (placed[b]["x"], placed[b]["y"]))
            assert abs(got - math.dist(spots[a], spots[b])) < 0.05

def test_recordings_saved_in_phone_ranging_format(tmp_path, monkeypatch):
    import json
    import struct
    import numpy as np
    from app.core.config import settings
    monkeypatch.setattr(settings, "save_calibrations", True)
    monkeypatch.setattr(settings, "calibration_dir", str(tmp_path))
    code, host, ids = make_party(["Ana", "Ben", "Cy"])
    spots = dict(zip(ids, [(0, 0), (3, 0.5), (1.5, 2.5)]))
    cal = api.post(f"/api/rooms/{code}/calibrate", headers=host).json()
    for phone, (pcm, expected) in record(ids, spots, cal, 0.01, np.random.default_rng(5)).items():
        api.post(f"/api/rooms/{code}/calibration/{cal['id']}/audio/{phone}?sampleRate=48000&expectedOwnIndex={expected}", content=pcm)
    folder = next(tmp_path.glob("*/round1"))
    wav = (folder / f"{ids[0]}.wav").read_bytes()
    assert struct.unpack("<H", wav[20:22])[0] == 3 and struct.unpack("<I", wav[24:28])[0] == 48000  # float32, rate at byte 24
    assert struct.unpack("<I", wav[40:44])[0] == len(wav) - 44
    result = json.loads((folder / "result.json").read_text())
    heard = result["result"]["detections"][ids[0]]["heard"][ids[1]]
    assert heard["snrDb"] > 25 and heard["index"] > 0

def test_rules_and_model_are_combined():
    from app.services.beeps import choose
    assert choose((1000.0, 0.9), (1010.0, 30)) == (1000.0, "both", None)          # agree within 1 ms
    assert choose((1000.0, 0.8), (1400.0, 30)) == (1000.0, "model", 1400.0)       # confident model wins
    assert choose((1000.0, 0.2), (1400.0, 25)) == (1400.0, "rules", 1000.0)       # unsure model, loud rule
    assert choose(None, (1400.0, 10)) is None                                     # weak rule alone: nothing
    assert choose((1000.0, 0.3), None) == (1000.0, "model", None)

def test_backup_pick_rescues_an_impossible_pair():
    from app.services.calibration import rescue
    c = 343.0
    gaps = {"a": {"b": {"gap": 0.5 + 0.004, "alt": None}},
            "b": {"a": {"gap": -0.5 - 0.020, "alt": -0.5 + 0.004}}}  # primary would give a negative distance
    out = rescue(["a", "b"], gaps, c)
    d = (c / 2) * (out["a"]["b"]["gap"] + out["b"]["a"]["gap"])
    assert abs(d - 343 * 0.004) < 1e-9

def test_calibrate_needs_two_mics():
    code, host, ids = make_party(["Solo"])
    assert api.post(f"/api/rooms/{code}/calibrate", headers=host).status_code == 400
