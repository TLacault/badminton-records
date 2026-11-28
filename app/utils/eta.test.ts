import { describe, expect, it } from 'vitest'
import { formatTimeLeft, timeLeft } from './eta'

describe('timeLeft', () => {
  it('projects the pace since the first reading over what remains', () => {
    // 20% done in 2 minutes from 0: 8 more minutes.
    expect(timeLeft({ at: 0, p: 0 }, 120_000, 0.2)).toBe(480_000)
    // Counted from where it was first seen, not from zero (a reload mid-render).
    expect(timeLeft({ at: 0, p: 0.5 }, 60_000, 0.75)).toBe(60_000)
    expect(timeLeft({ at: 0, p: 0.5 }, 60_000, 0.5)).toBeNull()
    expect(timeLeft({ at: 0, p: 0 }, 60_000, 1)).toBeNull()
  })

  it('reads as minutes and hours', () => {
    expect(formatTimeLeft(20_000)).toBe('<1 min')
    expect(formatTimeLeft(4 * 60_000)).toBe('4 min')
    expect(formatTimeLeft(65 * 60_000)).toBe('1 h 05')
  })
})
