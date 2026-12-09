"""
The cues: each bookend's sound. Few sounds, low: a whoosh in, one punch where
the logo lands, a real racket smash on the VS or on the set's winning score, a
whoosh out. Times come from the GSAP timelines in brand/video/*.html, each
sound one frame after its picture.

An event is (time, kit sound, peak level in dBFS, alignment): `peak` puts the
sound's loudest moment on the time (whooshes), `onset` starts it there (hits).
Levels are absolute peaks, so a cue sits under the song or the match sound
instead of over it.
"""
from pathlib import Path

import numpy as np
from dsp import SR, peak_time, silence

KIT = Path(__file__).resolve().parents[1] / "kit"
FRAME = 1 / 30
_cache = {}


def sound(name):
    if name not in _cache:
        from scipy.io import wavfile
        sr, x = wavfile.read(KIT / f"{name}.wav")
        x = x.astype(float) / 32768
        _cache[name] = (x / (np.abs(x).max() + 1e-12))
    return _cache[name]


def render(seconds, events, swap=None):
    """swap: {kit sound: other kit sound or None}, to hear an alternative (None drops it)."""
    out = silence(seconds)
    for at, name, peak_db, *rest in events:
        name = (swap or {}).get(name, name)
        if name is None:
            continue
        x = sound(name) * 10 ** (peak_db / 20)
        shift = peak_time(x) if rest and rest[0] == "peak" else 0.0
        start = int(round((at + FRAME - shift) * SR))
        if start < 0:
            x, start = x[-start:], 0
        end = min(len(out), start + len(x))
        out[start:end] += x[:end - start]
    return np.clip(out, -0.9, 0.9)


def intro(details=True, offset=0.0, out_at=5.3):
    """intro.html (offset 0) and short-intro.html (its match card comes 0.5 s later)."""
    ev = [
        (0.08, "whoosh-soft", -20, "peak"),       # the slashes close in
        (0.33, "hit-a", -10),                     # the logo lands
    ]
    if details:
        ev += [
            (2.55 + offset, "whoosh-b", -20, "peak"),  # the two sides fly in
            (2.76 + offset, "smash-a", -12),           # VS: a racket on the shuttle
        ]
    ev.append((out_at + 0.45, "whoosh-a", -15, "peak"))  # the wipe into the match
    return ev


def outro(details=True, wipe_in=True, cta=False):
    """outro.html (YouTube), wide-outro.html and short-outro.html."""
    end = 5.4 if details else 0.2
    ev = []
    if wipe_in:
        ev.append((0.12, "whoosh-soft", -20, "peak"))  # the ink wipes across
    if details:
        ev.append((0.5, "whoosh-c", -24, "peak"))      # the result table opens
    ev.append((end, "hit-b", -11))                     # the end screen lands
    if cta:
        ev.append((end + 0.32, "whoosh-soft", -24, "peak"))  # the subscribe line
    return ev


def transition(kind="set"):
    """transition.html: the set card (or a plain break)."""
    if kind != "set":
        return [(0.32, "whoosh-a", -15, "peak"), (0.44, "hit-c", -14), (1.45, "whoosh-b", -18, "peak")]
    return [
        (0.32, "whoosh-a", -15, "peak"),  # the blade crosses, the ink covers
        (1.16, "smash-a", -12),           # the winner's number lands
        (3.62, "whoosh-b", -18, "peak"),  # the ink leaves
    ]


CUES = {
    "yt-intro": (6.0, lambda: intro(details=True, out_at=5.3)),
    "yt-set-card": (4.0, lambda: transition("set")),
    "yt-outro": (15.0, lambda: outro(details=True, wipe_in=False)),
    "highlights-intro": (6.0, lambda: intro(details=True, out_at=5.3)),
    "highlights-intro-short": (3.5, lambda: intro(details=False, out_at=2.85)),
    "highlights-outro": (15.0, lambda: outro(details=True)),
    "highlights-outro-short": (10.0, lambda: outro(details=False)),
    "short-intro": (6.5, lambda: intro(details=True, offset=0.5, out_at=5.8)),
    "short-intro-short": (3.5, lambda: intro(details=False, out_at=2.85)),
    "short-outro": (10.0, lambda: outro(details=True, cta=True)),
    "short-outro-short": (5.0, lambda: outro(details=False, cta=True)),
}


if __name__ == "__main__":
    import os
    import sys
    from dsp import write
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    for name, (seconds, make) in CUES.items():
        write(os.path.join(out, f"{name}.wav"), render(seconds, make()))
        print(name)
