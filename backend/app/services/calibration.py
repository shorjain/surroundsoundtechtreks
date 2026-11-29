"""Calibration: every phone beeps in its own slot while all of them record.

Each phone finds the beeps in its own recording (frontend/src/services/ranging) and reports
local gaps: how long after its own beep it heard each other phone's. Adding the two directions
of a pair cancels every clock, leaving the distance (phone_ranging/ranging/gaps.py). The
distances become a 2D map (phone_ranging/localization/solve.py).

A map from distances alone can be rotated or mirrored freely, so the host orients it
(`view`), and each phone's left/right pan comes from its oriented x.
"""
import math
import numpy as np
from phone_ranging.localization.solve import solve_layout
from phone_ranging.ranging.gaps import distances_from_gaps, screen_distances, speed_of_sound

CHIRP = {"f0": 2000, "f1": 6000, "duration": 0.01}
LEAD_IN_S = 0.5     # recording runs before slot 0
SLOT_S = 0.5        # wider than the search window in detectArrivals.js
COUNTDOWN_MS = 4000  # time for every phone to see the schedule and open its mic
REPORT_GRACE_MS = 8000  # after recording ends: time to detect and report


def schedule(device_ids, now_ms, cal_id):
    record_s = LEAD_IN_S + len(device_ids) * SLOT_S + 0.4
    start = now_ms + COUNTDOWN_MS
    return {
        "id": cal_id, "status": "listening", "startAt": start,
        "leadInS": LEAD_IN_S, "slotSeconds": SLOT_S, "recordSeconds": record_s, "chirp": CHIRP,
        "slots": {d: k for k, d in enumerate(device_ids)},
        "deadline": start + record_s * 1000 + REPORT_GRACE_MS,
        "reports": {}, "result": None,
    }


def solve(cal):
    """Reports -> {placements: {id: {x, y, ellipse}}, unplaced: {id: reason}, error}."""
    slots = list(cal["slots"])
    reports = cal.get("reports") or {}
    heard = [d for d in slots if (reports.get(d) or {}).get("ok")]
    unplaced = {d: ("No report" if d not in reports else reports[d].get("error") or "Couldn't hear itself")
                for d in slots if d not in heard}
    if len(heard) < 2:
        return {"placements": {}, "unplaced": unplaced, "error": "Fewer than 2 phones heard the beeps"}

    c = speed_of_sound(20)
    gaps = rescue(heard, {d: reports[d].get("gaps") or {} for d in heard}, c)
    ranged = distances_from_gaps(heard, gaps, {}, c, CHIRP["f1"] - CHIRP["f0"])
    usable, _ = screen_distances(ranged["distances"], 30.0)
    placeable = [d for d in heard if any(d in (m["a"], m["b"]) for m in usable)]
    for d in heard:
        if d not in placeable:
            unplaced[d] = "Not heard by the others"
    if len(placeable) < 2:
        return {"placements": {}, "unplaced": unplaced, "error": "Phones didn't hear each other"}
    try:
        layout = solve_layout({"phones": placeable, "distances": usable})
    except Exception as exc:  # bad geometry is a result, not a crash
        return {"placements": {}, "unplaced": unplaced, "error": str(exc)}

    placements = {p["id"]: {"x": p["x"], "y": p["y"], "ellipse": p["ellipse"]} for p in layout["phones"]}
    return {"placements": placements, "unplaced": unplaced, "error": None,
            "rmsCm": round(100 * (layout["stats"].get("rmsResidual") or 0), 1),
            "timing": timing(placeable, ranged["offsets"], usable, cal["slots"], cal["slotSeconds"])}


def rescue(ids, gaps, c, lo=0.05, hi=30.0):
    """Each direction of a pair may carry a backup pick ("alt": the rules' or the model's answer
    when they disagreed, beeps.py). If the primary picks give an impossible distance, try the
    backups, fewest swaps first. Returns a copy of gaps with the chosen pick in "gap"."""
    out = {i: {j: dict(g) for j, g in (gaps.get(i) or {}).items()} for i in ids}
    for x, i in enumerate(ids):
        for j in ids[x + 1:]:
            gij, gji = out[i].get(j), out[j].get(i)
            if not gij or not gji:
                continue
            ok = lambda a, b: lo < (c / 2) * (a + b) < hi
            if ok(gij["gap"], gji["gap"]):
                continue
            tries = [(gij.get("alt"), gji["gap"]), (gij["gap"], gji.get("alt")), (gij.get("alt"), gji.get("alt"))]
            for a, b in tries:
                if a is not None and b is not None and ok(a, b):
                    gij["gap"], gji["gap"] = a, b
                    break
    return out


def timing(ids, offsets, usable, slots, slot_s, max_ms=250):
    """How late each phone's speaker really sounds vs the others, in ms (mean 0).

    Two-way ranging leaves e_ij = T_j - T_i: when j's beep actually left its speaker minus when
    i's did (gaps.py). Every beep was scheduled the same way the music is, so after removing the
    planned slot spacing, what's left is each phone's real playback timing error: clock-sync error
    plus output latency the browser doesn't report. Least squares over every pair, then the
    music on each phone is shifted by minus its error, so they sound together.
    """
    pairs = [(m["a"], m["b"]) for m in usable if m["a"] in ids and m["b"] in ids]
    if not pairs:
        return {}
    index = {d: k for k, d in enumerate(ids)}
    rows, rhs = [], []
    for a, b in pairs:
        e = (offsets.get(a) or {}).get(b)
        if e is None or not math.isfinite(e):
            continue
        row = [0.0] * len(ids)
        row[index[b]], row[index[a]] = 1.0, -1.0
        rows.append(row)
        rhs.append(e - (slots[b] - slots[a]) * slot_s)
    if not rows:
        return {}
    rows.append([1.0] * len(ids))  # pin the mean at zero: only differences are measurable
    rhs.append(0.0)
    err, *_ = np.linalg.lstsq(np.array(rows), np.array(rhs), rcond=None)
    return {d: round(float(err[index[d]]) * 1000, 2) for d in ids if abs(err[index[d]]) * 1000 <= max_ms}


def orient(placements, view):
    """Rotate then mirror the map the way the host set it. Centred on the phones' middle."""
    if not placements:
        return {}
    a = math.radians(view.get("rotateDeg", 0))
    flip = -1 if view.get("flip") else 1
    cx = sum(p["x"] for p in placements.values()) / len(placements)
    cy = sum(p["y"] for p in placements.values()) / len(placements)
    out = {}
    for d, p in placements.items():
        x, y = p["x"] - cx, p["y"] - cy
        rx, ry = x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a)
        e = dict(p["ellipse"])
        e["angleRad"] = flip * (e["angleRad"] + a)
        out[d] = {"x": flip * rx, "y": ry, "ellipse": e}
    return out


def sync_ms(timing_ms, oriented, speed=343.0):
    """Per-phone shift for the music, in ms (negative = play earlier).

    Cancels each phone's measured playback error, then lets phones farther from the middle of
    the room play a touch earlier so every phone's sound reaches the middle together.
    """
    if not timing_ms:
        return {}
    far = {d: math.hypot(p["x"], p["y"]) for d, p in oriented.items() if d in timing_ms}
    mean_far = sum(far.values()) / len(far) if far else 0.0
    return {d: round(-t - (far[d] - mean_far) / speed * 1000 if d in far else -t, 2) for d, t in timing_ms.items()}


def pans(oriented):
    """-1 = far left, +1 = far right. Phones closer than 30 cm to the middle line share both sides."""
    if not oriented:
        return {}
    span = max(abs(p["x"]) for p in oriented.values())
    if span < 0.3:
        return {d: 0.0 for d in oriented}
    return {d: max(-1.0, min(1.0, p["x"] / span)) for d, p in oriented.items()}
