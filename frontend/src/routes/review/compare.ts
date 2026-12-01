import type { Video } from '@/api/models'
import { humanDuration, humanSize } from '@/lib/format'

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
    { label: 'Tags', value: v.tags.join(' '), better: false },
    { label: 'Folder', value: v.folder === '.' ? 'library root' : v.folder, better: false },
  ]
  return rows.filter((row) => row.value)
}
