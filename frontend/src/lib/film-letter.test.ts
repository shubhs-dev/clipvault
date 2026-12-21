import { describe, expect, it } from 'vitest'
import { filmLetter, logoLetter, logoSvg } from './film-letter'

describe("the logo's letter", () => {
  it("is the first of the library's name that can be drawn, without its accent", () => {
    expect(logoLetter('Movies')).toBe('M')
    expect(logoLetter('  élan')).toBe('E')
    expect(logoLetter('_2024 clips')).toBe('2')
    expect(logoLetter('映画')).toBe('V')
    expect(logoLetter('')).toBe('V')
    expect(logoLetter(undefined)).toBe('V')
  })

  it('stays on its tile, holes apart, for every letter and digit', () => {
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') {
      expect(logoLetter(c)).toBe(c)
      const { holes, hole, strokes, fill } = filmLetter(c)
      expect(strokes.length > 0 || fill !== undefined, c).toBe(true)
      expect(holes.length, c).toBeGreaterThan(3)
      for (const [i, [x, y]] of holes.entries()) {
        expect(Math.min(x, y) >= 3 && Math.max(x, y) + hole <= 29, `${c} ${x},${y}`).toBe(true)
        for (const [a, b] of holes.slice(i + 1)) expect(Math.hypot(a - x, b - y), c).toBeGreaterThan(hole)
      }
      expect(logoSvg(c, 'navy', 'white')).not.toMatch(/NaN|undefined/)
    }
  })
})
