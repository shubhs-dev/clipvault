import { describe, expect, it } from 'vitest'
import { STRIP_FRAMES, frameAt } from './filmstrip'

describe('frameAt', () => {
  it('maps a pointer across the thumbnail onto the strip, clamped', () => {
    expect(frameAt(0, 120)).toBe(0)
    expect(frameAt(119.9, 120)).toBe(STRIP_FRAMES - 1)
    expect(frameAt(60, 120)).toBe(6)
    expect(frameAt(-5, 120)).toBe(0)
    expect(frameAt(500, 120)).toBe(STRIP_FRAMES - 1)
    expect(frameAt(10, 0)).toBe(0)
  })
})
