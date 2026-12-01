import type { LibraryVideo, PartMember, Video } from '@/api/models'
import { humanDuration, humanSize } from '@/lib/format'

/** The "1080p · 10-bit · 3:07 · 120 MB" facts of a card. */
export function videoMeta(v: Video): string[] {
  return [
    v.resolution,
    v.bit_depth > 8 ? `${v.bit_depth}-bit` : '',
    v.duration ? humanDuration(v.duration) : '',
    v.size ? humanSize(v.size) : '',
  ].filter(Boolean)
}

/** A video from a parts set carries which parts it holds. */
export const isPart = (v: Video): v is PartMember => 'first' in v

export function partLabel(m: PartMember): string {
  const n = m.first === m.last ? `Part ${m.first}` : `Parts ${m.first}–${m.last}`
  return m.total ? `${n} of ${m.total}` : n
}

export interface DuplicateSet {
  group: number
  head: LibraryVideo
  videos: LibraryVideo[]
}

/** The Duplicates view's flat list, which the server keeps grouped, as its sets. A set can
 * straddle two pages, so the grouping is by consecutive `group`, rebuilt as pages arrive. */
export function groupDuplicates(videos: LibraryVideo[]): DuplicateSet[] {
  const sets: DuplicateSet[] = []
  for (const v of videos) {
    const last = sets.at(-1)
    if (last && v.group === last.group) last.videos.push(v)
    else sets.push({ group: v.group ?? -1, head: v, videos: [v] })
  }
  return sets
}
