// The filmstrip's frame count: the server's index.STRIP_FRAMES (core.FP_FRAMES), which the
// API doesn't describe. Change both together.
export const STRIP_FRAMES = 12

/** The frame under a pointer `x` pixels into a thumbnail `width` wide. */
export function frameAt(x: number, width: number): number {
  if (width <= 0) return 0
  return Math.min(STRIP_FRAMES - 1, Math.max(0, Math.floor((x / width) * STRIP_FRAMES)))
}
