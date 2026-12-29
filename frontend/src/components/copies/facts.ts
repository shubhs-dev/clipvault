import type { AudioTrack, Fact, MediaInfo, Video } from '@/api/models'
import { humanBitrate, humanDuration, humanSize } from '@/lib/format'

export interface FactRow {
  label: string
  /** One value per copy, in their order; '' when a copy has none. */
  values: string[]
  /** The fact the server may say a copy is best on; absent for rows that never count. */
  fact?: Fact
  /** Only with every detail shown: it says little about which copy to keep. */
  detail?: boolean
}

/**
 * The rows under the compared copies' thumbnails, a value for each copy. Which value is best is
 * the server's to say (`Judgement.best`); this only words the facts. Rows no copy has a value
 * for are left out, and those from ffprobe are absent when it read none of the files.
 */
export function factRows(copies: Video[]): FactRow[] {
  const of = (value: (v: Video) => string) => copies.map(value)
  const media = (value: (m: NonNullable<Video['media']>) => string) => of((v) => (v.media ? value(v.media) : ''))
  const rows: FactRow[] = [
    { label: 'Resolution', fact: 'resolution', values: of((v) => v.resolution || 'unknown') },
    { label: 'Length', fact: 'length', values: of((v) => (v.duration ? humanDuration(v.duration) : 'unknown')) },
    { label: 'Size', fact: 'size', values: of((v) => (v.size ? humanSize(v.size) : 'unknown')) },
    { label: 'Bit depth', fact: 'bit_depth', values: of((v) => `${v.bit_depth}-bit`) },
    { label: 'Frame rate', fact: 'frame_rate', values: media(fpsText) },
    {
      label: 'Video bitrate',
      fact: 'video_bitrate',
      values: media(videoBitrateText),
    },
    { label: 'Codec', values: media(codecText) },
    { label: 'Audio', fact: 'audio', values: media((m) => audioText(m.audio)) },
    { label: 'Subtitles', fact: 'subtitles', values: of((v) => (v.has_sub ? 'yes' : 'no')) },
    { label: 'Folder', values: of((v) => (v.folder === '.' ? 'library root' : v.folder)) },
    { label: 'Container', detail: true, values: media((m) => m.container) },
    { label: 'Overall bitrate', detail: true, values: media((m) => (m.bitrate ? humanBitrate(m.bitrate) : '')) },
    { label: 'Encoder', detail: true, values: media((m) => m.encoder) },
    { label: 'Tags', detail: true, values: of((v) => v.tags.join(' ')) },
  ]
  return rows.filter((row) => row.values.some(Boolean))
}

const ALWAYS: readonly (Fact | undefined)[] = ['resolution', 'length', 'size']

/** The rows worth reading first: resolution, length and size, then whatever differs. */
export const mainRows = (rows: FactRow[]): FactRow[] =>
  rows.filter((row) => ALWAYS.includes(row.fact) || (!row.detail && new Set(row.values).size > 1))

const fpsText = (m: MediaInfo) => (m.fps ? `${Number(m.fps.toFixed(2))} fps` : '')
const codecText = (m: MediaInfo) => [m.video_codec, m.video_profile].filter(Boolean).join(' ')
const videoBitrateText = (m: MediaInfo) =>
  m.video_bitrate ? `${humanBitrate(m.video_bitrate)}${m.video_bitrate_estimated ? ' (est.)' : ''}` : ''

/** One video's facts from ffprobe, worded as beside compared copies. The overall bitrate stands
 * in where the video's own isn't known. */
export function mediaFacts(m: MediaInfo): [label: string, value: string][] {
  return [
    ['Frame rate', fpsText(m)],
    m.video_bitrate
      ? ['Video bitrate', videoBitrateText(m)]
      : ['Overall bitrate', m.bitrate ? humanBitrate(m.bitrate) : ''],
    ['Codec', codecText(m)],
    ['Container', m.container],
    ['Audio', audioText(m.audio)],
  ]
}

/** "AAC stereo 128 kb/s (eng)"; a layout ffprobe doesn't name is a channel count. */
function trackText(t: AudioTrack): string {
  const layout = t.layout.replace(/\(side\)$/, '') || (t.channels ? `${t.channels} ch` : '')
  const lang = t.language ? `(${t.language})` : ''
  return [t.codec, layout, t.bitrate ? humanBitrate(t.bitrate) : '', lang].filter(Boolean).join(' ')
}

/** One track on one line; several start with a count, each track on a line of its own so the
 * narrow phone column wraps between tracks rather than mid-track. */
export function audioText(tracks: AudioTrack[]): string {
  if (tracks.length === 0) return 'none'
  const [only] = tracks
  if (tracks.length === 1 && only) return trackText(only)
  return [`${tracks.length} tracks:`, ...tracks.map(trackText)].join('\n')
}
