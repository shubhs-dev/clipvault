// What the downloads and the encoder are doing, read from the live state for the nav's
// summaries and the tab's title. Each is a `useLiveSelect` selector returning plain values,
// rounded, so a component using one re-renders only when what it shows changes.
import type { Pipeline, State } from '@/api/models'
import { humanRate, humanTimeLeft } from '@/lib/format'

/** The whole batch's progress: 2 of 4 files done and half the third is 62%. Null when
 * nothing is being encoded. */
export function batchPercent(p: Pipeline): number | null {
  if (!p.current) return null
  const total = Math.max(p.batch_total, 1)
  return Math.min(100, ((p.batch_done + p.current.percent / 100) / total) * 100)
}

export interface DownloadActivity {
  /** Overall percent (whole number), while something downloads or waits to. */
  percent: number | null
  /** "2 downloading · 1 queued · 3.1 MB/s" */
  line: string
  /** "1 to name · 2 failed" */
  hint: string
}

/** The download queue at a glance; null when there's nothing to say. */
export function downloadActivity(state: State): DownloadActivity | null {
  const o = state.overall
  const active = o.running > 0 || o.queued > 0
  const line = [
    o.running > 0 && `${o.running} downloading`,
    o.queued > 0 && `${o.queued} queued`,
    !!o.paused && `${o.paused} paused`,
    o.running > 0 && humanRate(o.speed),
  ]
    .filter(Boolean)
    .join(' · ')
  const hint = [o.naming > 0 && `${o.naming} to name`, o.failed > 0 && `${o.failed} failed`].filter(Boolean).join(' · ')
  if (!active && !hint && !o.paused) return null
  return { percent: active ? Math.round(o.percent) : null, line, hint }
}

const WAITING_TEXT: Partial<Record<string, string>> = {
  paused: 'paused',
  outside_hours: 'outside hours',
  high_load: 'waiting for a lower load',
  disk_missing: 'disk missing',
  merging: 'merging',
}

export interface EncodingActivity {
  /** The batch's percent (whole number) while a file is being encoded. */
  percent: number | null
  /** "file 2 of 4 · 12m 05s left", or the reason nothing is encoding ("paused"). */
  line: string
  /** Something the owner has to see to (the disk is unplugged). */
  problem: boolean
}

/** The encoder at a glance; null in download-only mode, and when it's just watching. */
export function encodingActivity(state: State): EncodingActivity | null {
  const p = state.pipeline
  if (!p) return null
  const percent = batchPercent(p)
  const cur = p.current
  if (cur && percent !== null) {
    const parts = [
      p.batch_total > 1 ? `file ${p.batch_done + 1} of ${p.batch_total}` : '1 file',
      cur.step === 'encoding' ? cur.eta != null && `${humanTimeLeft(cur.eta)} left` : 'checking',
      p.paused && 'pausing after this file',
    ]
    return { percent: Math.round(percent), line: parts.filter(Boolean).join(' · '), problem: false }
  }
  const waiting = p.paused ? 'paused' : WAITING_TEXT[p.state]
  if (!waiting) return null
  return { percent: null, line: waiting, problem: p.state === 'disk_missing' }
}

/** The tab's title: the library's name (clipvault in download-only mode, which has no library),
 * with the download or encode percent while one runs. */
export function tabTitle(state: State): string {
  const name = (state.mode === 'download-only' ? '' : state.library_name) || 'clipvault'
  const downloads = state.overall.running > 0 ? Math.round(state.overall.percent) : null
  if (downloads !== null) return `${name} · ${downloads}%`
  const encoding = state.pipeline ? batchPercent(state.pipeline) : null
  return encoding !== null ? `${name} · encoding ${Math.round(encoding)}%` : name
}
