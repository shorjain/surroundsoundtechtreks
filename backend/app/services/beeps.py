"""Find the calibration beeps in one phone's recording, with the trained beep finder.

Ported from phone-ranging: chirp.js and matchedFilter.js (the beep and its matched filter),
detectArrivals.js (own beep first, then a window per other phone), frontend/app/beepnet.js and
model/net.py (the model and how its pick is refined).

The model (models_ml/beepnet.onnx, run v2-recolor, 212k parameters) looks at one 0.35 s window
of 48 kHz audio and says where the beep's direct sound starts, or that there is none. It beats
the old "earliest peak 20 dB over the noise" rule most where rooms are loud: 79% vs 28% of beeps
found under 10 dB SNR. The matched filter still measures the exact sample.
"""
import math
from functools import lru_cache
from pathlib import Path
import numpy as np

RATE = 48000
WINDOW = 16800          # 0.35 s, what the model was trained on
POOL = 8                # the model answers in 8-sample frames
TOL = 2                 # frames either side that count as the same answer
BEFORE_S = 0.15         # a peer's beep can come this early (clock + speaker latency spread)
MODEL = Path(__file__).resolve().parent.parent / "models_ml" / "beepnet.onnx"


def chirp(f0=2000, f1=6000, duration=0.01, rate=RATE, taper=0.1, delay=0.0, n=None):
    """Linear chirp with Tukey ramps (chirp.js). `delay` places it at a fractional sample."""
    n = n or round(duration * rate)
    t = np.arange(n) / rate - delay
    k = (f1 - f0) / duration
    x = np.sin(2 * np.pi * (f0 * t + 0.5 * k * t * t))
    ramp = taper / 2 * duration
    w = np.ones_like(t)
    up, down = t < ramp, t > duration - ramp
    w[up] = 0.5 * (1 - np.cos(np.pi * t[up] / ramp))
    w[down] = 0.5 * (1 - np.cos(np.pi * (duration - t[down]) / ramp))
    w[(t < 0) | (t > duration)] = 0
    return x * w


def envelope(x, template):
    """Analytic matched-filter envelope (matchedFilter.js). Index k = a chirp starting at sample k."""
    n = 1 << int(np.ceil(np.log2(len(x) + len(template))))
    spec = np.fft.fft(x, n) * np.conj(np.fft.fft(template, n))
    spec[n // 2 + 1:] = 0
    spec[1:n // 2] *= 2
    return np.abs(np.fft.ifft(spec))[: len(x)] / np.dot(template, template)


def to_rate(x, rate):
    """Linear resampling to 48 kHz; plenty for a 2 to 6 kHz chirp."""
    if rate == RATE:
        return x
    t = np.arange(round(len(x) * RATE / rate)) * rate / RATE
    return np.interp(t, np.arange(len(x)), x)


def parabolic(env, k):
    if k <= 0 or k >= len(env) - 1:
        return float(k)
    a, b, c = env[k - 1], env[k], env[k + 1]
    d = a - 2 * b + c
    return k + (float(np.clip(0.5 * (a - c) / d, -0.5, 0.5)) if abs(d) > 1e-12 else 0.0)


@lru_cache
def session():
    import onnxruntime as ort
    return ort.InferenceSession(str(MODEL), providers=["CPUExecutionProvider"])


def rules_pick(env, start, noise, template_len, min_snr_db=12.0, relative=0.35):
    """phone-ranging's detectArrivals.js findEarliestPeak on one window: the EARLIEST peak above
    both the noise floor x min SNR and `relative` x the window's tallest peak (a reflection always
    arrives later than the direct sound). Returns (index, snrDb) or None."""
    lo, hi = max(1, start), min(len(env) - 1, start + WINDOW - template_len)
    if hi - lo < 3:
        return None
    seg = env[lo:hi]
    threshold = max(noise * 10 ** (min_snr_db / 20), relative * float(seg.max()))
    above = np.nonzero(seg >= threshold)[0]
    if not len(above):
        return None
    k = lo + int(above[0])
    while k + 1 < hi and env[k + 1] > env[k]:  # climb to the top of that hump
        k += 1
    return parabolic(env, k), 20 * math.log10(env[k] / noise)


def choose(model, rule):
    """Combine the model's and the rules' pick for one window.
    model: (index, conf) or None; rule: (index, snrDb) or None.
    Returns (primary index, source, backup index or None) or None."""
    if model and rule and abs(model[0] - rule[0]) <= RATE / 1000:  # agree within 1 ms
        return model[0], "both", None
    if model and rule:
        if model[1] >= 0.5:
            return model[0], "model", rule[0]
        if rule[1] >= 20:
            return rule[0], "rules", model[0]
        return (model[0], "model", rule[0]) if model[1] >= 0.3 else (rule[0], "rules", model[0])
    if model and model[1] >= 0.25:
        return model[0], "model", None
    if rule and rule[1] >= 18:
        return rule[0], "rules", None
    return None


def model_picks(windows):
    """windows (B, WINDOW) -> list of (frame or None, confidence)."""
    prob = session().run(None, {"audio": windows.astype(np.float32)})[0]
    frames = prob.shape[1] - 1
    kernel = np.ones(2 * TOL + 1)
    out = []
    for p in prob:
        mass = np.convolve(p[:frames], kernel, mode="same")
        best = int(np.argmax(mass))
        out.append((None, float(p[frames])) if p[frames] >= mass[best] else (best, float(mass[best])))
    return out


def detect(samples, rate, me, slots, slot_s, chirp_cfg, expected_own=None):
    """One phone's recording -> {ok, gaps: {other: {gap, snrDb, conf}}, ownSnrDb, error}.

    gap = (when I heard `other`'s beep - when I heard my own) in seconds, detectArrivals.js eq. (2).
    """
    x = to_rate(np.asarray(samples, dtype=np.float64), rate)
    if expected_own is not None:
        expected_own = expected_own * RATE / rate
    template = chirp(chirp_cfg["f0"], chirp_cfg["f1"], chirp_cfg["duration"])
    env = envelope(x, template)
    noise = float(np.median(env)) + 1e-12

    # 1. My own beep: by far the loudest thing my mic hears, near where I scheduled it.
    lo, hi = 0, len(env) - len(template)
    if expected_own is not None:
        lo = max(0, int(expected_own - 0.1 * RATE))
        hi = min(hi, int(expected_own + slot_s * 0.6 * RATE))
    if hi - lo < POOL:
        return {"ok": False, "error": "Recording too short", "gaps": {}}
    own = parabolic(env, lo + int(np.argmax(env[lo:hi])))
    own_snr = 20 * math.log10(env[int(round(own))] / noise)
    if own_snr < 12:
        return {"ok": False, "error": "Couldn't hear its own beep", "gaps": {}, "ownSnrDb": own_snr}

    # 2. Everyone else: one model window each, around where their slot puts them.
    others = [o for o in slots if o != me]
    starts, windows = [], []
    for other in others:
        start = int(round(own + (slots[other] - slots[me]) * slot_s * RATE - BEFORE_S * RATE))
        w = np.zeros(WINDOW)
        a, b = max(0, start), min(len(x), start + WINDOW)
        if b > a:
            w[a - start: b - start] = x[a:b]
        starts.append(start)
        windows.append(w)
    picks = model_picks(np.stack(windows)) if windows else []

    gaps, heard = {}, {}
    back = rate / RATE  # indices back at the recording's own rate (phone-ranging's field format)
    for other, start, (frame, conf) in zip(others, starts, picks):
        model = None
        if frame is not None:
            # The matched-filter peak within one frame either side of the model's frame.
            lo = min(max(start + frame * POOL - POOL, 0), len(env) - 3 * POOL)
            model = (parabolic(env, lo + int(np.argmax(env[lo: lo + 3 * POOL]))), conf)
        rule = rules_pick(env, start, noise, len(template))
        pick = choose(model, rule)
        if not pick:
            heard[other] = None
            continue
        arrival, source, backup = pick
        snr = 20 * math.log10(env[int(round(arrival))] / noise)
        gaps[other] = {"gap": (arrival - own) / RATE, "snrDb": snr, "conf": model[1] if model else None, "src": source,
                       "alt": None if backup is None else (backup - own) / RATE}
        heard[other] = {"index": arrival * back, "snrDb": snr, "earliestWasStrongest": source != "model"}
    return {"ok": True, "gaps": gaps, "ownSnrDb": own_snr, "ownIndex": own * back, "heard": heard}
