"""
Badminton Records sound design: the building blocks.

Everything is synthesised here, seeded, so every file in the kit is own work and
comes out identical on every run. 48 kHz, stereo float arrays shaped (n, 2).
"""
import numpy as np
from scipy import signal

SR = 48000


def rng(seed):
    return np.random.default_rng(seed)


def t_axis(seconds):
    return np.arange(int(round(seconds * SR))) / SR


def silence(seconds):
    return np.zeros((int(round(seconds * SR)), 2))


# --- sources -----------------------------------------------------------------

def noise(seconds, colour="white", seed=0):
    """Mono noise; pink and brown shaped in the spectrum (1/f, 1/f²)."""
    n = int(round(seconds * SR))
    x = rng(seed).standard_normal(n)
    if colour == "white":
        return x
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1 / SR)
    f[0] = f[1]
    spec /= np.sqrt(f) if colour == "pink" else f
    y = np.fft.irfft(spec, n)
    return y / (np.abs(y).max() + 1e-12)


def sweep(freq, phase=0.0):
    """A sine whose frequency follows the array `freq` (Hz per sample)."""
    return np.sin(phase + 2 * np.pi * np.cumsum(freq) / SR)


def saw(freq, seed=0):
    """Band-limited-enough saw (polyBLEP) following `freq` per sample."""
    dt = freq / SR
    ph = (np.cumsum(dt) + rng(seed).random()) % 1.0
    y = 2 * ph - 1
    # polyBLEP at the wrap
    m = ph < dt
    t = ph[m] / dt[m]
    y[m] -= t + t - t * t - 1
    m = ph > 1 - dt
    t = (ph[m] - 1) / dt[m]
    y[m] -= t * t + t + t + 1
    return y


def cents(c):
    return 2 ** (c / 1200)


# --- envelopes ---------------------------------------------------------------

def adsr(n, a, d, s, r_start, r):
    """Attack/decay/sustain level, then release from r_start (all seconds)."""
    t = np.arange(n) / SR
    e = np.where(t < a, t / max(a, 1e-6), s + (1 - s) * np.exp(-(t - a) / max(d, 1e-6)))
    rel = np.clip((t - r_start) / max(r, 1e-6), 0, 1)
    return e * np.where(t > r_start, np.exp(-5 * rel), 1)


def exp_decay(n, tau):
    return np.exp(-np.arange(n) / SR / tau)


def swell(n, peak_at, rise_pow=3.0, fall_tau=0.08):
    """Grows to 1 at `peak_at` (s) along a power curve, then falls off exponentially."""
    t = np.arange(n) / SR
    up = np.clip(t / peak_at, 0, 1) ** rise_pow
    down = np.exp(-np.clip(t - peak_at, 0, None) / fall_tau)
    return np.where(t <= peak_at, up, down)


# --- filters -----------------------------------------------------------------

def bp(x, lo, hi, order=2):
    sos = signal.butter(order, [lo, min(hi, SR / 2 - 100)], "bandpass", fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def lp(x, f, order=2):
    sos = signal.butter(order, min(f, SR / 2 - 100), "lowpass", fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def hp(x, f, order=2):
    sos = signal.butter(order, f, "highpass", fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def moving_bp(x, centre, q, block=128):
    """Band-pass whose centre follows `centre` (Hz per sample): RBJ biquad, coefficients per block, state carried."""
    y = np.zeros_like(x)
    zi = np.zeros(2)
    for s in range(0, len(x), block):
        f = float(np.clip(centre[min(s + block // 2, len(x) - 1)], 30, SR / 2 - 500))
        w = 2 * np.pi * f / SR
        alpha = np.sin(w) / (2 * q)
        b = np.array([alpha, 0, -alpha])
        a = np.array([1 + alpha, -2 * np.cos(w), 1 - alpha])
        y[s:s + block], zi = signal.lfilter(b / a[0], a / a[0], x[s:s + block], zi=zi)
    return y


def moving_lp(x, cutoff, q=0.707, block=128):
    y = np.zeros_like(x)
    zi = np.zeros(2)
    for s in range(0, len(x), block):
        f = float(np.clip(cutoff[min(s + block // 2, len(x) - 1)], 30, SR / 2 - 500))
        w = 2 * np.pi * f / SR
        alpha = np.sin(w) / (2 * q)
        c = np.cos(w)
        b = np.array([(1 - c) / 2, 1 - c, (1 - c) / 2])
        a = np.array([1 + alpha, -2 * c, 1 - alpha])
        y[s:s + block], zi = signal.lfilter(b / a[0], a / a[0], x[s:s + block], zi=zi)
    return y


# --- space -------------------------------------------------------------------

def pan(mono, position):
    """Equal-power pan; `position` -1 (left) … 1 (right), scalar or per sample."""
    p = (np.asarray(position) + 1) * np.pi / 4
    return np.stack([mono * np.cos(p), mono * np.sin(p)], axis=1)


def stereo(mono):
    return np.stack([mono, mono], axis=1)


def reverb(x, seconds=1.8, mix=0.25, darkness=4000, predelay=0.012, seed=7):
    """Convolution with a made impulse: decorrelated decaying noise per side, darker as it fades."""
    n = int(seconds * SR)
    r = rng(seed)
    t = np.arange(n) / SR
    decay = np.exp(-6.9 * t / seconds)
    ir = np.zeros((n, 2))
    for ch in range(2):
        bright = r.standard_normal(n)
        dark = lp(r.standard_normal(n), darkness * 0.25)
        dark /= np.abs(dark).max() + 1e-9
        bright /= np.abs(bright).max() + 1e-9
        fade = np.clip(t / (seconds * 0.6), 0, 1)
        ir[:, ch] = (bright * (1 - fade) * 0.6 + dark * fade) * decay
    ir = lp(ir, darkness)
    pre = int(predelay * SR)
    ir = np.vstack([np.zeros((pre, 2)), ir])
    ir /= np.sqrt((ir ** 2).sum(axis=0, keepdims=True)) + 1e-9
    if x.ndim == 1:
        x = stereo(x)
    wet = np.stack([signal.fftconvolve(x[:, c], ir[:, c]) for c in range(2)], axis=1)
    dry = np.vstack([x, np.zeros((len(wet) - len(x), 2))])
    return dry * (1 - mix) + wet * mix * 0.9


def widen(x, amount=0.3, ms=9):
    """Haas-style width on the side signal only (mono stays intact)."""
    d = int(ms * SR / 1000)
    mid = (x[:, 0] + x[:, 1]) / 2
    side = (x[:, 0] - x[:, 1]) / 2
    delayed = np.concatenate([np.zeros(d), mid[:-d]]) * amount
    side = side + hp(delayed, 600)
    return np.stack([mid + side, mid - side], axis=1)


# --- dynamics ----------------------------------------------------------------

def drive(x, amount=2.0):
    return np.tanh(x * amount) / np.tanh(amount)


def limit(x, ceiling_db=-1.0, release=0.08, lookahead=0.004):
    """Look-ahead peak limiter to a sample-peak ceiling (true peak handled by a 4x check in master())."""
    ceiling = 10 ** (ceiling_db / 20)
    peak = np.abs(x).max(axis=1) if x.ndim == 2 else np.abs(x)
    la = max(1, int(lookahead * SR))
    from scipy.ndimage import maximum_filter1d
    need = np.minimum(1.0, ceiling / np.maximum(maximum_filter1d(peak, la * 2 + 1), 1e-9))
    # instant attack, exponential release
    g = np.empty_like(need)
    a = np.exp(-1 / (release * SR))
    cur = 1.0
    for i, v in enumerate(need):
        cur = v if v < cur else a * cur + (1 - a) * v
        g[i] = cur
    return x * (g[:, None] if x.ndim == 2 else g)


def true_peak_db(x):
    up = signal.resample_poly(x, 4, 1, axis=0)
    return 20 * np.log10(np.abs(up).max() + 1e-12)


def master(x, ceiling_db=-1.0):
    """Limited until the 4x-oversampled peak sits at or under the ceiling."""
    y = limit(x, ceiling_db)
    for _ in range(4):
        over = true_peak_db(y) - ceiling_db
        if over <= 0.05:
            break
        y = limit(y * 10 ** (-over / 20), ceiling_db)
    return y


def normalise(x, peak_db=-1.0):
    return x * (10 ** (peak_db / 20) / (np.abs(x).max() + 1e-12))


def fade(x, fin=0.002, fout=0.01):
    n = len(x)
    e = np.ones(n)
    a, b = int(fin * SR), int(fout * SR)
    if a:
        e[:a] = np.linspace(0, 1, a)
    if b:
        e[-b:] *= np.linspace(1, 0, b)
    return x * (e[:, None] if x.ndim == 2 else e)


def write(path, x):
    from scipy.io import wavfile
    x = np.clip(x, -1, 1)
    wavfile.write(path, SR, (x * 32767).astype(np.int16))


def peak_time(x, smooth=0.01):
    """Where a sound hits (s): the maximum of its smoothed envelope."""
    m = np.abs(x).max(axis=1) if x.ndim == 2 else np.abs(x)
    k = max(1, int(smooth * SR))
    env = np.convolve(m, np.ones(k) / k, mode="same")
    return int(np.argmax(env)) / SR
