// The Downloads page's reading of the live state, kept apart from its components.
import type { DownloadRow, State } from '@/api/models'

export interface Groups {
  downloadOnly: boolean
  target: string
  naming: number[]
  active: number[]
  waiting: number[]
  failed: number[]
  done: number[]
  /** The queued downloads waiting for a slot, in the order they'll start: they can move. */
  line: number[]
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
    line: [],
  }
  const running = state.downloads.filter((d) => d.status === 'downloading')
  // A failed download waiting out its automatic retry's delay rejoins the back of the queue.
  const queued = state.downloads
    .filter((d) => d.status === 'queued' && !d.retry_waiting)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id)
  const retrying = state.downloads.filter((d) => d.status === 'queued' && d.retry_waiting)
  groups.active = [...running, ...queued, ...retrying].map((d) => d.id)
  groups.line = queued.map((d) => d.id)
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


const AUTO_RETRY_OFF: NonNullable<State['auto_retry']> = { on: false, max_retries: 5, delay: 30 }

/** The auto-retry switch and its limits; off when the state doesn't say. */
export const autoRetryOf = (state: State) => state.auto_retry ?? AUTO_RETRY_OFF
export const maxRetriesOf = (state: State) => autoRetryOf(state).max_retries

/** "retry 2 of 5" on a download that is on an automatic retry; '' otherwise. */
export function retryText(row: DownloadRow, max = AUTO_RETRY_OFF.max_retries): string {
  return row.retries ? `retry ${row.retries} of ${max}` : ''
}
