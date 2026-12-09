import type { ReelSong } from './types'

/** A song's tempo and where its beats fall: `offset` is the first beat, in song seconds. */
export interface Beat { bpm: number, offset: number }

/** Marks per beat on the timeline: every 4th beat (a bar), every 2nd, every beat, every half beat. */
export const BEAT_DIVISIONS = [
  { every: 4, label: '1/4' },
  { every: 2, label: '1/2' },
  { every: 1, label: 'Beat' },
  { every: 0.5, label: '×2' },
] as const

/** In-place radix-2 FFT (re, im), length a power of two. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!]
      ;[im[i], im[j]] = [im[j]!, im[i]!]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b]! * cr - im[b]! * ci
        const ti = re[b]! * ci + im[b]! * cr
        re[b] = re[a]! - tr
        im[b] = im[a]! - ti
        re[a] = re[a]! + tr
        im[a] = im[a]! + ti
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
}

/**
 * Onset strength from a mono signal, one value every `hop` seconds: spectral
 * flux, how much every frequency got louder than the frame before (log
 * magnitude, rises only), summed. Kicks, snares and hats all count.
 */
export function onsetEnvelope(samples: ArrayLike<number>, rate: number, hop = 0.01): number[] {
  const size = 512
  const step = Math.max(1, Math.round(rate * hop))
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  let prev: Float64Array | null = null
  const out: number[] = []
  for (let start = 0; start + size <= samples.length; start += step) {
    for (let i = 0; i < size; i++) {
      re[i] = samples[start + i]! * win[i]!
      im[i] = 0
    }
    fft(re, im)
    const mag = new Float64Array(size / 2)
    let flux = 0
    for (let k = 0; k < size / 2; k++) {
      mag[k] = Math.log1p(100 * Math.hypot(re[k]!, im[k]!))
      if (prev) flux += Math.max(0, mag[k]! - prev[k]!)
    }
    out.push(flux)
    prev = mag
  }
  return out
}

/** How early the flux envelope reads a hit (measured on clicks: 0.05 s at 8 kHz, 512-sample frames). */
const FLUX_LATENCY = 0.05

function at(env: ArrayLike<number>, i: number): number {
  const k = Math.floor(i)
  const f = i - k
  return (env[k] ?? 0) * (1 - f) + (env[k + 1] ?? 0) * f
}

/**
 * Tempo from the onset envelope's autocorrelation, read as a comb: a tempo
 * scores by how well its beat, and two, three and four beats on, repeat (a
 * lone repeating hi-hat figure does not). 60–200 BPM, leaning to ~120 so a
 * half or double tempo does not win on a tie. Then the period and phase that
 * land the most onsets across the whole song: a grid that still fits at the
 * end of the track, not only at the start.
 */
export function detectBeat(env: readonly number[], hop = 0.01): Beat | null {
  const n = env.length
  if (n * hop < 6) return null
  const mean = env.reduce((s, v) => s + v, 0) / n
  const x = env.map(v => v - mean)
  const maxLag = Math.min(Math.ceil(4.2 / hop), Math.floor(n / 2))
  const acf = new Float64Array(maxLag + 2)
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0
    for (let i = 0; i + lag < n; i++) s += x[i]! * x[i + lag]!
    acf[lag] = s / (n - lag)
  }
  let best = { score: -Infinity, bpm: 0 }
  for (let bpm = 60; bpm <= 200; bpm += 0.25) {
    const lag = 60 / bpm / hop
    let s = 0
    for (let k = 1; k <= 4 && k * lag < maxLag; k++) s += at(acf, k * lag)
    const score = (s / 4) * Math.exp(-0.5 * Math.log2(bpm / 120) ** 2)
    if (score > best.score) best = { score, bpm }
  }
  if (!best.bpm || best.score <= 0) return null
  const lag = 60 / best.bpm / hop

  // Fine search: the period within ±1 %, every phase a hop apart.
  let top = { score: -Infinity, period: lag, phase: 0 }
  for (let k = -20; k <= 20; k++) {
    const period = lag * (1 + k * 0.0005)
    for (let phase = 0; phase < period; phase += 1) {
      let s = 0
      for (let t = phase; t < n; t += period) s += at(env, t)
      if (s > top.score) top = { score: s, period, phase }
    }
  }
  const seconds = top.period * hop
  // A frame's flux peaks when the hit is ~50 ms into its 64 ms window: the envelope reads that early.
  const offset = (top.phase * hop + FLUX_LATENCY) % seconds
  return { bpm: Math.round((60 / seconds) * 100) / 100, offset: Math.round(offset * 1000) / 1000 }
}

/**
 * Film seconds of the marks under a song: one every `every` beats, inside the
 * part of the film it plays (`span`), following its start point and its loop.
 */
export function beatMarks(song: ReelSong, beat: Beat, every: number, span: { from: number, to: number }): number[] {
  const step = (60 / beat.bpm) * every
  if (!(step > 0) || span.to <= span.from) return []
  const marks: number[] = []
  // Song seconds play from startAt at film `at`; a loop starts over at the song's top.
  const cycle = song.loop && song.duration ? song.duration : Infinity
  let songStart = song.startAt
  let filmStart = song.at
  while (filmStart < span.to && marks.length < 5000) {
    const songEnd = Math.min(cycle, songStart + (span.to - filmStart))
    let k = Math.ceil((songStart - beat.offset) / step - 1e-9)
    for (let s = beat.offset + k * step; s < songEnd; s = beat.offset + ++k * step) {
      const t = filmStart + (s - songStart)
      if (t >= span.from && t <= span.to) marks.push(Math.round(t * 1000) / 1000)
    }
    if (cycle === Infinity) break
    filmStart += cycle - songStart
    songStart = 0
  }
  return marks
}

/** The nearest mark to `t`, or null; `marks` sorted. */
export function nearestMark(marks: readonly number[], t: number): number | null {
  let lo = 0
  let hi = marks.length - 1
  if (hi < 0) return null
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (marks[mid]! < t) lo = mid + 1
    else hi = mid
  }
  const a = marks[lo]!
  const b = marks[lo - 1]
  return b !== undefined && t - b < a - t ? b : a
}
