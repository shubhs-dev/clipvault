// The Downloads page's reading of the live state, kept apart from its components.
import type { DownloadRow, State } from '@/api/models'

export interface Groups {
  /** The library's Mac download folder, if it has one: what waits there is moved in by hand. */
  downloadFolder: string | null
  naming: number[]
  active: number[]
  waiting: number[]
  failed: number[]
  done: number[]
  /** The queued downloads waiting for a slot, in the order they'll start: they can move. */
  line: number[]
  /** Downloads paused by hand (they show in the In progress tab). */
  paused: number[]
  /** The In progress tab by site (its lane): running, queued, retrying, then paused; each site's
   * `line` is where a move acts. Sites in the order their first download shows. */
  sites: SiteGroup[]
}

export interface SiteGroup {
  site: string
  ids: number[]
  line: number[]
}

/** Which rows go in which group, by id: the list re-renders only when this changes, and each
 * row renders itself from its own cache entry. */
export function groupDownloads(state: State): Groups {
  const groups: Groups = {
    downloadFolder: state.download_folder ?? null,
    naming: [],
    active: [],
    waiting: [],
    failed: [],
    done: [],
    line: [],
    paused: [],
    sites: [],
  }
  const running = state.downloads.filter((d) => d.status === 'downloading')
  // A failed download waiting out its automatic retry's delay rejoins the back of the queue.
  const queued = state.downloads
    .filter((d) => d.status === 'queued' && !d.retry_waiting)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id)
  const retrying = state.downloads.filter((d) => d.status === 'queued' && d.retry_waiting)
  const paused = state.downloads
    .filter((d) => d.status === 'paused')
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id)
  const inProgress = [...running, ...queued, ...retrying, ...paused]
  groups.active = inProgress.map((d) => d.id)
  groups.line = queued.map((d) => d.id)
  groups.paused = paused.map((d) => d.id)
  const bySite = new Map<string, SiteGroup>()
  for (const d of inProgress) {
    const site = d.site ?? ''
    let group = bySite.get(site)
    if (!group) {
      group = { site, ids: [], line: [] }
      bySite.set(site, group)
    }
    group.ids.push(d.id)
    if (d.status === 'queued' && !d.retry_waiting) group.line.push(d.id)
  }
  groups.sites = [...bySite.values()]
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

export interface EncodeBadge {
  text: string
  destructive: boolean
}

/** A waiting download's encode in the Mac download folder while the library's disk is away, as
 * its badge says it; null when there's nothing to say: not waiting, or not yet encoded and not
 * about to be (the disk is there, or its file waits elsewhere, such as the library root after a
 * name clash): the pipeline encodes it once it's moved in. `awayFolder` is the Mac download
 * folder while the disk is away, else null. */
export function encodeBadge(row: DownloadRow, awayFolder: string | null): EncodeBadge | null {
  if (row.status !== 'downloaded') return null
  switch (row.encode ?? '') {
    case 'encoding':
      return { text: 'encoding', destructive: false }
    case 'encoded':
      return { text: 'encoded', destructive: false }
    case 'skipped':
      return { text: 'likely a downgrade', destructive: false }
    case 'failed':
      return { text: 'encode failed', destructive: true }
    default:
      return awayFolder && row.file.startsWith(`${awayFolder}/`)
        ? { text: 'waiting to encode', destructive: false }
        : null
  }
}

/** The Mac download folder while the library's disk is away (what's there is encoded), else null. */
export function awayFolderOf(state: State): string | null {
  return (state.library_disk ?? 'present') !== 'present' ? (state.download_folder ?? null) : null
}

/** A site's header line: "devtube.example · 2 running · 3 waiting · 4.1 MB/s each". */
export function siteLine(site: string, pace: State['pace'] | undefined): string {
  const lane = pace?.sites?.find((s) => s.site === site)
  if (!lane) return site || 'other'
  const parts = [site || 'other', `${lane.running} running`]
  if (lane.waiting) parts.push(`${lane.waiting} waiting`)
  if (lane.running && lane.speed) parts.push(`${(lane.speed / 1_000_000).toFixed(1)} MB/s each`)
  return parts.join(' · ')
}
