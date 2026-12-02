import type { AudioTrack, MediaInfo, Video } from '@/api/models'
import { humanBitrate, humanDuration, humanSize } from '@/lib/format'

/** Why the pipeline parked a file instead of deciding (`ReviewItem.reason`). */
const VERDICT: Record<string, string> = {
  ambiguous: 'Same video, and neither copy is clearly better',
  downgrade: "Lower resolution than the library's copy",
  upgrade: "Better than the library's copy",
  more_complete: "Longer than the library's copy",
}
export const verdictText = (reason: string) => VERDICT[reason] ?? reason

export interface Fact {
  label: string
  value: string
  /** This copy beats the other one on this fact. */
  better: boolean
}

/**
 * The rows under one side's thumbnail. `other` is the copy it's compared with: a row is
 * `better` when this side has the higher resolution, bit depth or length, the smaller file,
 * or subtitles the other lacks. Length needs a margin (a second) because encodes round it.
 *
 * The rows from ffprobe (`media`, absent when the file couldn't be read) are marked more
 * sparingly, since they only hint at quality:
 * - Codec, container and the overall bitrate never: HEVC at half the bitrate of H.264 can look
 *   the same, and the overall bitrate is just size over length (Size already speaks for that).
 * - Video bitrate only against the same codec at the same resolution, measured on both sides
 *   (not estimated) and more than 10% higher: then more bits usually means less compression.
 * - Frame rate when more than 1 fps higher (29.97 against 30 is the same thing).
 * - Audio when it has at least as many tracks and at least as many channels on its widest
 *   track, and more of one of them; a copy with more tracks but fewer channels isn't marked.
 */
export function facts(v: Video, other: Video | null): Fact[] {
  const rows: Fact[] = [
    { label: 'Resolution', value: v.resolution || 'unknown', better: other !== null && v.height > other.height },
    { label: 'Bit depth', value: `${v.bit_depth}-bit`, better: other !== null && v.bit_depth > other.bit_depth },
    {
      label: 'Length',
      value: v.duration ? humanDuration(v.duration) : '',
      better: other !== null && v.duration > other.duration + 1,
    },
    {
      label: 'Size',
      value: v.size ? humanSize(v.size) : '',
      better: other !== null && v.size > 0 && other.size > 0 && v.size < other.size,
    },
    { label: 'Subtitles', value: v.has_sub ? 'yes' : 'no', better: other !== null && v.has_sub && !other.has_sub },
    ...mediaFacts(v, other),
    { label: 'Tags', value: v.tags.join(' '), better: false },
    { label: 'Folder', value: v.folder === '.' ? 'library root' : v.folder, better: false },
  ]
  return rows.filter((row) => row.value)
}

function mediaFacts(v: Video, other: Video | null): Fact[] {
  const m = v.media
  if (!m) return []
  const o = other?.media ?? null
  const sameKind = o !== null && other !== null && m.video_codec === o.video_codec && v.height === other.height
  return [
    { label: 'Codec', value: [m.video_codec, m.video_profile].filter(Boolean).join(' '), better: false },
    { label: 'Container', value: m.container, better: false },
    { label: 'Encoder', value: m.encoder, better: false },
    {
      label: 'Frame rate',
      value: m.fps ? `${Number(m.fps.toFixed(2))} fps` : '',
      better: !!m.fps && !!o?.fps && m.fps > o.fps + 1,
    },
    { label: 'Overall bitrate', value: m.bitrate ? humanBitrate(m.bitrate) : '', better: false },
    {
      label: m.video_bitrate_estimated ? 'Video bitrate (est.)' : 'Video bitrate',
      value: m.video_bitrate ? humanBitrate(m.video_bitrate) : '',
      better:
        sameKind &&
        !m.video_bitrate_estimated &&
        !o.video_bitrate_estimated &&
        !!m.video_bitrate &&
        !!o.video_bitrate &&
        m.video_bitrate > o.video_bitrate * 1.1,
    },
    { label: 'Audio', value: audioText(m.audio), better: o !== null && betterAudio(m, o) },
  ]
}

const widest = (tracks: AudioTrack[]) => Math.max(0, ...tracks.map((t) => t.channels ?? 0))

function betterAudio(m: MediaInfo, o: MediaInfo): boolean {
  const [tracks, otherTracks] = [m.audio.length, o.audio.length]
  const [channels, otherChannels] = [widest(m.audio), widest(o.audio)]
  return tracks >= otherTracks && channels >= otherChannels && (tracks > otherTracks || channels > otherChannels)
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
