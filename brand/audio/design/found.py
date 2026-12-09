"""
The kit, from recorded CC0 sounds (Freesound, public domain: no credit needed, safe on monetised YouTube).

Each sound is cut from its download (`.reel-cache/fs/dl/<freesound id>.mp3`, fetched by hand once), trimmed,
its tail faded, rumble under 40 Hz removed, and written to brand/audio/kit/ at a -1 dBFS peak. The cues set
the level, not the files. Sources and links: brand/audio/SOURCES.md.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from dsp import SR, fade, hp, normalise, write

DL = Path(__file__).resolve().parents[3] / ".reel-cache/fs/dl"
KIT = Path(__file__).resolve().parents[1] / "kit"

# name: (freesound id, start s, length s, tail fade s, high-pass Hz)
SOUNDS = {
    "whoosh-a": (877978, 0.0, 1.1, 0.4, 60),     # Qvantor, Whoosh Fast Pass-By
    "whoosh-b": (459999, 0.0, 1.2, 0.5, 60),     # florianreichelt, Swoosh
    "whoosh-c": (432292, 0.0, 0.52, 0.25, 80),   # AudioPapkin, Swoosh
    "whoosh-soft": (60007, 0.0, 0.45, 0.2, 120),  # qubodup, Swipe Whoosh
    "whoosh-low": (683096, 0.3, 1.4, 0.5, 40),   # florianreichelt, Woosh
    "hit-a": (645898, 0.0, 1.0, 0.5, 40),        # AudioPapkin, Impact sfx 027
    "hit-b": (755057, 0.0, 1.1, 0.6, 40),        # AudioPapkin, Impact SFX PS 020
    "hit-c": (751843, 0.05, 1.2, 0.6, 40),       # AudioPapkin, Impact SFX PS 012
    "smash-a": (418533, 0.66, 0.5, 0.3, 300),    # 14FPanskaBubik_L, Badminton hit
    "smash-b": (497962, 5.45, 0.45, 0.25, 300),  # 16HPanskaResatko, Badminton
    # second round, for the logo, VS and end screen: dry, short, no ring
    "kick-subby": (400707, 0.0, 0.6, 0.3, 30),   # Mattc90, Subby Kick Drum
    "kick-hard": (190551, 0.0, 0.45, 0.2, 30),   # Renovatio871, Kick_Drum_Hard_#3
    "kick-deep": (102130, 0.0, 0.44, 0.2, 30),   # NoirPantalon, Hard_Subby_Kick
    "thud-low": (879272, 0.0, 0.53, 0.25, 30),   # Qvantor, Low Thud
    "thud": (275160, 0.0, 0.6, 0.3, 40),         # Bird_man, Thud
    "smash-tennis": (412863, 0.0, 0.5, 0.25, 80),  # gprosser, Tennis smash
    "punch": (348242, 0.0, 0.4, 0.2, 60),        # newagesoup, PUNCH-BOXING-03
    "snare": (240434, 0.0, 0.5, 0.25, 80),       # WillOlis, Punchy Snare
}


def load(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(float)


def gate_head(x, floor_db=-40):
    """Drops the quiet lead-in before the sound starts."""
    m = np.abs(x).max(axis=1)
    on = np.where(m > m.max() * 10 ** (floor_db / 20))[0]
    return x[max(0, on[0] - int(0.003 * SR)):] if len(on) else x


def make(name):
    sid, start, length, tail, cut = SOUNDS[name]
    x = load(DL / f"{sid}.mp3")
    x = x[int(start * SR):]
    x = gate_head(x)[: int(length * SR)]
    x = hp(x, cut)
    return normalise(fade(x, 0.002, tail), -1)


if __name__ == "__main__":
    KIT.mkdir(exist_ok=True)
    for name in (sys.argv[1:] or SOUNDS):
        write(KIT / f"{name}.wav", make(name))
        print(name)
