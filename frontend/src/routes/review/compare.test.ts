import { describe, expect, it } from 'vitest'
import { mediaInfo, video } from '@/test/fixtures'
import { audioText, facts, verdictText } from './compare'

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

  describe('what ffprobe read', () => {
    const value = (v: ReturnType<typeof video>, label: string) => facts(v, null).find((f) => f.label === label)?.value
    const same = { height: 1080, resolution: '1080p', size: 5_000_000, duration: 90, bit_depth: 8 }

    it('shows codec, container, frame rate, bitrates and audio', () => {
      const v = video(5, { media: mediaInfo({ encoder: 'HandBrake 1.8.0' }) })
      expect(value(v, 'Codec')).toBe('H.264 High')
      expect(value(v, 'Container')).toBe('MP4')
      expect(value(v, 'Encoder')).toBe('HandBrake 1.8.0')
      expect(value(v, 'Frame rate')).toBe('29.97 fps')
      expect(value(v, 'Overall bitrate')).toBe('4.1 Mb/s')
      expect(value(v, 'Video bitrate')).toBe('4.0 Mb/s')
      expect(value(v, 'Audio')).toBe('AAC stereo 128 kb/s (eng)')
    })

    it('says when the video bitrate is an estimate, and leaves out what ffprobe did not say', () => {
      const v = video(5, { media: mediaInfo({ video_bitrate_estimated: true, bitrate: null, fps: null }) })
      expect(value(v, 'Video bitrate (est.)')).toBe('4.0 Mb/s')
      const labels = facts(v, null).map((f) => f.label)
      expect(labels).not.toContain('Overall bitrate')
      expect(labels).not.toContain('Frame rate')
      expect(labels).not.toContain('Encoder')
      expect(facts(video(6), null).map((f) => f.label)).not.toContain('Codec')
    })

    it('lists several audio tracks a line each', () => {
      expect(
        audioText([
          { codec: 'AAC', channels: 2, layout: 'stereo', bitrate: 128_000, language: 'eng' },
          { codec: 'AC-3', channels: 6, layout: '5.1(side)', bitrate: 384_000, language: '' },
          { codec: 'Opus', channels: 3, layout: '', bitrate: null, language: '' },
        ]),
      ).toBe('3 tracks:\nAAC stereo 128 kb/s (eng)\nAC-3 5.1 384 kb/s\nOpus 3 ch')
      expect(audioText([])).toBe('none')
    })

    it('marks a higher video bitrate only against the same codec and resolution', () => {
      const low = video(7, { ...same, media: mediaInfo({ video_bitrate: 3_000_000 }) })
      const high = video(8, { ...same, media: mediaInfo({ video_bitrate: 6_000_000 }) })
      expect(better(high, low)).toEqual(['Video bitrate'])
      const hevc = video(9, { ...same, media: mediaInfo({ video_codec: 'HEVC', video_bitrate: 6_000_000 }) })
      expect(better(hevc, low)).toEqual([])
      const close = video(10, { ...same, media: mediaInfo({ video_bitrate: 3_200_000 }) })
      expect(better(close, low)).toEqual([])
      const guessed = video(11, { ...same, media: mediaInfo({ video_bitrate: 6_000_000, video_bitrate_estimated: true }) })
      expect(better(guessed, low)).toEqual([])
    })

    it('marks a clearly higher frame rate, and more audio only when nothing is worse', () => {
      const base = video(12, { ...same, media: mediaInfo({ video_bitrate: null }) })
      const fast = video(13, { ...same, media: mediaInfo({ video_bitrate: null, fps: 60 }) })
      const thirty = video(14, { ...same, media: mediaInfo({ video_bitrate: null, fps: 30 }) })
      expect(better(fast, base)).toEqual(['Frame rate'])
      expect(better(thirty, base)).toEqual([])
      const surround = { codec: 'AC-3', channels: 6, layout: '5.1', bitrate: 384_000, language: '' }
      const stereo = { codec: 'AAC', channels: 2, layout: 'stereo', bitrate: 128_000, language: '' }
      const two = video(15, { ...same, media: mediaInfo({ video_bitrate: null, audio: [stereo, stereo] }) })
      const one51 = video(16, { ...same, media: mediaInfo({ video_bitrate: null, audio: [surround] }) })
      expect(better(two, base)).toEqual(['Audio'])
      expect(better(one51, base)).toEqual(['Audio'])
      expect(better(two, one51)).toEqual([])
      expect(better(one51, two)).toEqual([])
    })

    it('never marks codec, container or the overall bitrate', () => {
      const a = video(17, { ...same, media: mediaInfo({ video_codec: 'HEVC', container: 'MKV', bitrate: 9_000_000, video_bitrate: null }) })
      const b = video(18, { ...same, media: mediaInfo({ video_bitrate: null }) })
      expect(better(a, b)).toEqual([])
    })
  })

  it('explains why a file was parked, and passes an unknown reason through', () => {
    expect(verdictText('downgrade')).toBe("Lower resolution than the library's copy")
    expect(verdictText('new_reason')).toBe('new_reason')
  })
})
