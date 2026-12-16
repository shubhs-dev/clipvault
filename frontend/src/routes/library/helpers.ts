import type { PartMember, Video } from '@/api/models'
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
