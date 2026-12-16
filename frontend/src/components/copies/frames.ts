import type { Video } from '@/api/models'

/** How many moments the frames can be compared at. */
export const MOMENTS = 12

/** Seconds into the copies to compare them at, spread over the shortest whose length is known, so
 * every copy has a frame there. Seconds, not a share of the length: copies of one video a moment
 * longer or shorter still show the same picture. Just the first frame when no length is known. */
export function moments(copies: Pick<Video, 'duration'>[]): number[] {
  const known = copies.map((c) => c.duration).filter((d) => d > 0)
  if (known.length === 0) return [0]
  const shortest = Math.min(...known)
  return Array.from({ length: MOMENTS }, (_, i) => (shortest * (i + 0.5)) / MOMENTS)
}

/** Whether the lengths are far enough apart (over a second, or one unknown) that the same second
 * may not be the same picture. */
export function mayNotLineUp(copies: Pick<Video, 'duration'>[]): boolean {
  const lengths = copies.map((c) => c.duration)
  return lengths.some((d) => d <= 0) || Math.max(...lengths) - Math.min(...lengths) > 1
}
