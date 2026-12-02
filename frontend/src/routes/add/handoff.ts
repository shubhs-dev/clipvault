/**
 * A download handed from the Downloads page to the add form on /add: Name on a bulk-pasted
 * row waiting for a name, or "Edit and re-add" on a cancelled or failed one. Held here (one
 * slot, like a sent link in `lib/sent.ts`) until the form is done with it, so it survives the
 * navigation between the two pages.
 */
import type { DownloadRow } from '@/api/models'

export interface Handoff {
  /** Tells two handoffs of the same row apart. */
  seq: number
  kind: 'naming' | 'reAdd'
  row: DownloadRow
}

let pending: Handoff | null = null
let lastSeq = 0
const listeners = new Set<() => void>()

function changed() {
  for (const listener of listeners) listener()
}

/** Open `row` in the add form (the caller then navigates to /add). Replaces one not yet done. */
export function handOff(kind: Handoff['kind'], row: DownloadRow): void {
  pending = { seq: ++lastSeq, kind, row }
  changed()
}

export function getHandoff(): Handoff | null {
  return pending
}

export function subscribeHandoff(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The form is done with handoff `seq` (added, cleared or replaced). A newer one stays. */
export function clearHandoff(seq: number): void {
  if (pending?.seq !== seq) return
  pending = null
  changed()
}

/** Whether the row is still in the state the handoff was for: a stale one (named, retried
 * or removed since) isn't opened. */
export function stillApplies(handoff: Handoff, row: DownloadRow | undefined): row is DownloadRow {
  if (!row) return false
  return handoff.kind === 'naming' ? row.status === 'naming' : row.status === 'failed' || row.status === 'cancelled'
}
