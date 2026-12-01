import { describe, expect, it } from 'vitest'
import { video } from '@/test/fixtures'
import { facts, verdictText } from './compare'

const better = (v: ReturnType<typeof video>, other: ReturnType<typeof video> | null) =>
  facts(v, other).filter((f) => f.better).map((f) => f.label)

describe('comparing a parked file with the library copy', () => {
  const copy = video(1, { height: 720, resolution: '720p', size: 9_000_000, duration: 100, bit_depth: 8 })

  it('marks what the parked file does better', () => {
    const parked = video(2, { height: 1080, resolution: '1080p', size: 6_000_000, duration: 120, bit_depth: 10, has_sub: true })
    expect(better(parked, copy)).toEqual(['Resolution', 'Bit depth', 'Length', 'Size', 'Subtitles'])
    expect(better(copy, parked)).toEqual([])
  })

  it('does not count a one-second length difference, or a bigger file, as better', () => {
    const parked = video(2, { height: 720, resolution: '720p', size: 12_000_000, duration: 100.8 })
    expect(better(parked, copy)).toEqual([])
  })

  it('marks nothing when there is no library copy to compare with', () => {
    expect(better(video(3), null)).toEqual([])
  })

  it('leaves out facts the file has none of', () => {
    const labels = facts(video(4, { duration: 0, tags: [] }), null).map((f) => f.label)
    expect(labels).not.toContain('Length')
    expect(labels).not.toContain('Tags')
  })

  it('explains why a file was parked, and passes an unknown reason through', () => {
    expect(verdictText('downgrade')).toBe("Lower resolution than the library's copy")
    expect(verdictText('new_reason')).toBe('new_reason')
  })
})
