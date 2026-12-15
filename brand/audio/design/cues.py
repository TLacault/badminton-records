"""
The cues: each bookend's sound, from the Fire kit. Few sounds, low: a fireball
whoosh for each move of the logo, a flame burst where it lands or locks, a burst
on the VS or on the set's winning score, a whoosh out. Times come from the GSAP timelines in brand/video/*.html, each
sound one frame after its picture.

An event is (time, kit sound, peak level in dBFS, alignment): `peak` puts the
sound's loudest moment on the time (whooshes), `onset` starts it there (hits).
Levels are absolute peaks, so a cue sits under the song or the match sound
instead of over it.
"""
from pathlib import Path

import numpy as np
from dsp import SR, peak_time, silence

# The Fire kit (CC0 fireball whooshes and flame bursts, brand/audio/SOURCES.md); the recorded kit is kit/ itself.
KIT = Path(__file__).resolve().parents[1] / "kit" / "fire"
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
    """intro.html (offset 0) and short-intro.html (its brand clears and its card comes 0.5 s later)."""
    ev = [
        (0.45, "whoosh-low", -20, "peak"),        # the logo comes out of the depth, spinning
        (0.8, "hit-a", -10),                      # it lands facing us, the brand shakes
    ]
    if details:
        ev += [
            (2.2 + offset, "whoosh-soft", -23, "peak"),  # it turns once more and rises over the card
            (2.55 + offset, "whoosh-b", -20, "peak"),    # the two sides fly in
            (2.76 + offset, "smash-a", -12),             # VS: a racket on the shuttle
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
        ev += [
            (0.5, "whoosh-c", -24, "peak"),            # the result comes in
            (3.5, "whoosh-low", -22, "peak"),          # the logo's layers fade in and press together
            (4.4, "hit-a", -11),                       # it locks
            (5.1, "whoosh-soft", -22, "peak"),         # it rises into the end card, turning
        ]
    ev.append((end, "hit-b", -12))                     # the end screen lands
    if cta:
        ev.append((end + 0.32, "whoosh-soft", -24, "peak"))  # the subscribe line
    return ev


def transition(kind="set"):
    """transition.html: the logo slides in, a circle opens behind it, the set card, and back out."""
    ev = [
        (0.35, "whoosh-a", -16, "peak"),     # the logo slides in toward the camera
        (0.75, "whoosh-low", -21, "peak"),   # the circle opens behind it over the frame
    ]
    if kind == "set":
        ev += [
            (1.25, "whoosh-soft", -24, "peak"),  # the logo spins away to nothing
            (2.1, "smash-a", -12),               # the set's winning score lands
            (3.3, "whoosh-soft", -24, "peak"),   # the logo spins back in
        ]
    ev += [
        (3.62, "whoosh-b", -18, "peak"),     # the circle closes onto the next point
        (3.85, "whoosh-c", -23, "peak"),     # the logo slides off
    ]
    return ev


CUES = {
    "yt-intro": (6.0, lambda: intro(details=True, out_at=5.3)),
    "yt-set-card": (5.0, lambda: transition("set")),  # the last whoosh tails past the sting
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
