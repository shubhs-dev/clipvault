// The Downloads page's reading of the live state, kept apart from its components.
import type { State } from '@/api/models'

export interface Groups {
  downloadOnly: boolean
  target: string
  naming: number[]
  active: number[]
  waiting: number[]
  failed: number[]
  done: number[]
}

/** Which rows go in which group, by id: the list re-renders only when this changes, and each
 * row renders itself from its own cache entry. */
export function groupDownloads(state: State): Groups {
  const groups: Groups = {
    downloadOnly: state.mode === 'download-only',
    target: state.target,
    naming: [],
    active: [],
    waiting: [],
    failed: [],
    done: [],
  }
  const running = state.downloads.filter((d) => d.status === 'downloading')
  const queued = state.downloads.filter((d) => d.status === 'queued')
  groups.active = [...running, ...queued].map((d) => d.id)
  for (const d of state.downloads) {
    if (d.status === 'naming') groups.naming.push(d.id)
    else if (d.status === 'downloaded') groups.waiting.push(d.id)
    else if (d.status === 'failed') groups.failed.push(d.id)
    else if (d.status === 'imported' || d.status === 'cancelled') groups.done.push(d.id)
  }
  groups.done.reverse() // newest first
  return groups
}

/** A cap as the user typed it: "5", "2.5" (no trailing zeros). */
const formatLimit = (mbps: number) => `${Number(mbps.toFixed(2))} MB/s`


/** "3 at once · auto · 18.2 MB/s total" or "2 at once · limited to 5 MB/s". Decimal MB/s. */
export function paceLine(p: State['pace']): string {
  const at = `${p.count} at once`
  if (p.mode === 'limited' && p.limit_mbps) return `${at} · limited to ${formatLimit(p.limit_mbps)}`
  return `${at} · auto · ${(p.speed / 1_000_000).toFixed(1)} MB/s total`
}

