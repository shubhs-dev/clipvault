import { describe, expect, it } from 'vitest'
import { mediaInfo, video } from '@/test/fixtures'
import { audioText, factRows, mainRows } from './facts'

const values = (rows: ReturnType<typeof factRows>, label: string) => rows.find((r) => r.label === label)?.values
const labels = (rows: ReturnType<typeof factRows>) => rows.map((r) => r.label)

describe('the facts of compared copies', () => {
  it('gives each copy a value on every row, so the rows line up', () => {
    const rows = factRows([
      video(1, { media: mediaInfo({ encoder: 'HandBrake 1.8.0' }), has_sub: true }),
      video(2, { media: null, duration: 0 }),
    ])
    expect(rows.every((r) => r.values.length === 2)).toBe(true)
    expect(values(rows, 'Codec')).toEqual(['H.264 High', ''])
    expect(values(rows, 'Frame rate')).toEqual(['29.97 fps', ''])
    expect(values(rows, 'Video bitrate')).toEqual(['4.0 Mb/s', ''])
    expect(values(rows, 'Overall bitrate')).toEqual(['4.1 Mb/s', ''])
    expect(values(rows, 'Encoder')).toEqual(['HandBrake 1.8.0', ''])
    expect(values(rows, 'Length')).toEqual(['1:30', 'unknown'])
    expect(values(rows, 'Subtitles')).toEqual(['yes', 'no'])
  })

  it('leaves out rows no copy has anything for, and marks an estimated bitrate', () => {
    const none = labels(factRows([video(1, { tags: [] }), video(2, { tags: [] })]))
    expect(none).not.toContain('Codec')
    expect(none).not.toContain('Tags')
    const rows = factRows([video(1, { media: mediaInfo({ video_bitrate_estimated: true, bitrate: null, fps: null }) })])
    expect(values(rows, 'Video bitrate')).toEqual(['4.0 Mb/s (est.)'])
    expect(labels(rows)).not.toContain('Overall bitrate')
    expect(labels(rows)).not.toContain('Frame rate')
  })

  it('shows resolution, length and size first, with only what else differs', () => {
    const same = factRows([video(1), video(2)])
    expect(labels(mainRows(same))).toEqual(['Resolution', 'Length', 'Size'])
    const rows = factRows([video(1, { bit_depth: 10, tags: ['Restored'] }), video(2, { folder: 'Old' })])
    // Tags differ too, but they only repeat what the rows above say.
    expect(labels(mainRows(rows))).toEqual(['Resolution', 'Length', 'Size', 'Bit depth', 'Folder'])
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
})
