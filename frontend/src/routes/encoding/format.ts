import type { Pipeline, RecentFile } from '@/api/models'

const STATE_TEXT: Record<string, string> = {
  starting: 'starting',
  scanning: 'scanning',
  encoding: 'encoding',
  idle: 'idle',
  paused: 'paused',
  outside_hours: 'outside hours',
  high_load: 'high load',
  disk_missing: 'disk missing',
}

/** The pipeline's state as the page header's badge shows it. */
export function stateText(p: Pipeline): string {
  if (p.paused && p.state === 'encoding') return 'pausing after this file'
  if (encodingAway(p)) return 'encoding on this Mac'
  return STATE_TEXT[p.state] ?? p.state
}

/** Whether the batch is downloads in the Mac download folder, encoded while the disk is away. */
export function encodingAway(p: Pipeline): boolean {
  return p.state === 'encoding' && p.detail === 'away'
}

/** How much smaller the encode came out, as "38%"; empty when there's no encoded size. */
export function savedPercent(r: RecentFile): string {
  if (!r.original_size || !r.compressed_size) return ''
  return `${Math.round((1 - r.compressed_size / r.original_size) * 100)}%`
}
