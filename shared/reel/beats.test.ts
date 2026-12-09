import type { ReelSong } from './types'
import { describe, expect, it } from 'vitest'
import { beatMarks, detectBeat, nearestMark, onsetEnvelope } from './beats'

/** A kick (decaying 60 Hz burst) every beat over quiet noise. */
function track(bpm: number, offset: number, seconds: number, rate = 8000): Float32Array {
  const out = new Float32Array(seconds * rate)
  let seed = 1
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 16807) % 2147483647
    out[i] = (seed / 2147483647 - 0.5) * 0.02
  }
  for (let t = offset; t < seconds; t += 60 / bpm) {
    const s = Math.round(t * rate)
    for (let i = 0; i < rate * 0.12 && s + i < out.length; i++) out[s + i]! += Math.sin(2 * Math.PI * 60 * i / rate) * Math.exp(-i / (rate * 0.03))
  }
  return out
}

describe('detectBeat', () => {
  it.each([[128, 0.37], [96, 0.12], [174, 0.05]])('finds %d BPM and its first beat', (bpm, offset) => {
    const beat = detectBeat(onsetEnvelope(track(bpm, offset, 60), 8000))!
    // Fast tempos may read at half time (174 as 87), as many listeners count them: the marks still fall on beats.
    const fold = beat.bpm * 1.5 < bpm ? beat.bpm * 2 : beat.bpm
    expect(Math.abs(fold - bpm)).toBeLessThan(0.3)
    const period = 60 / bpm
    const off = ((beat.offset - offset) % period + period) % period
    expect(Math.min(off, period - off)).toBeLessThan(0.025)
  })
})

describe('beatMarks', () => {
  const song = { at: 2, startAt: 10, duration: 20, loop: true } as ReelSong
  it('maps song beats to film seconds and follows the loop', () => {
    const marks = beatMarks(song, { bpm: 60, offset: 0.5 }, 1, { from: 2, to: 14 })
    // Song 10.5 → film 2.5; song ends at 20 (film 12), starts over: 0.5 → film 12.5.
    expect(marks.slice(0, 2)).toEqual([2.5, 3.5])
    expect(marks).toContain(11.5)
    expect(marks).toContain(12.5)
    expect(marks.at(-1)).toBe(13.5)
    expect(beatMarks(song, { bpm: 60, offset: 0.5 }, 4, { from: 2, to: 14 })).toEqual([4.5, 8.5, 12.5]) // bars counted from the song's first beat, not from where the film picks it up
  })
  it('finds the nearest', () => {
    expect(nearestMark([1, 2, 3], 2.4)).toBe(2)
    expect(nearestMark([1, 2, 3], 2.6)).toBe(3)
    expect(nearestMark([], 1)).toBeNull()
  })
})
