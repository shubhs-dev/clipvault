// The Downloads page's reading of the live state, kept apart from its components.
import type { Pipeline, State } from '@/api/models'

/** The whole batch's progress: 2 of 4 files done and half the third is 62%. Null when
 * nothing is being encoded. */
export function batchPercent(p: Pipeline): number | null {
  if (!p.current) return null
  const total = Math.max(p.batch_total, 1)
  return Math.min(100, ((p.batch_done + p.current.percent / 100) / total) * 100)
}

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

