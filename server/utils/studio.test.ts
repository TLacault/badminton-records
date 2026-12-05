import { describe, expect, it } from 'vitest'
import { framestampMinus } from './studio'

describe('Studio framestamps', () => {
  it('moves back whole seconds and keeps the frame', () => {
    expect(framestampMinus('4:56:28', 9)).toBe('4:47:28')
    expect(framestampMinus('10:05:03', 9)).toBe('9:56:03')
    expect(framestampMinus('1:00:04:10', 9)).toBe('59:55:10')
  })
})
