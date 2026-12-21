// Tells when the download queue finishes, from one state of its rows to the next.
import type { DownloadRow } from '@/api/models'

export type WatchedRow = Pick<DownloadRow, 'id' | 'status'> & { name: string }

export interface QueueFinished {
  /** The names of the videos downloaded since the queue last finished. */
  done: string[]
  /** How many failed for good (one waiting to be retried is still queued). */
  failed: number
}

const isActive = (status: WatchedRow['status'] | undefined) => status === 'queued' || status === 'downloading'

/** Feed it the rows of every state; it answers when a download ends and leaves nothing
 * downloading or queued. The first rows only say where things stand, so opening the page never
 * reports old downloads; and pausing or cancelling the last one isn't the queue finishing. */
export function watchQueue(): (rows: readonly WatchedRow[]) => QueueFinished | null {
  let before: Map<number, WatchedRow['status']> | null = null
  const ended = new Map<number, { name: string; ok: boolean }>()

  return (rows) => {
    let justEnded = false
    for (const { id, status, name } of rows) {
      if (isActive(status)) {
        ended.delete(id) // retried
      } else if (isActive(before?.get(id))) {
        const ok = status === 'downloaded' || status === 'imported'
        if (!ok && status !== 'failed') continue
        ended.set(id, { name, ok })
        justEnded = true
      }
    }
    before = new Map(rows.map((r) => [r.id, r.status]))
    if (!justEnded || rows.some((r) => isActive(r.status))) return null
    const all = [...ended.values()]
    ended.clear()
    return { done: all.filter((e) => e.ok).map((e) => e.name), failed: all.filter((e) => !e.ok).length }
  }
}

/** What to say about it: a title, and the videos by name. */
export function describeFinished({ done, failed }: QueueFinished): { title: string; body: string } {
  const videos = `${done.length} ${done.length === 1 ? 'video' : 'videos'} downloaded`
  const title = done.length === 0 ? 'Downloads stopped' : 'Downloads finished'
  const summary = [done.length > 0 && videos, failed > 0 && `${failed} failed`].filter(Boolean).join(', ')
  if (done.length === 0) return { title, body: summary }
  if (done.length === 1 && failed === 0) return { title, body: done[0]! }
  const shown = done.slice(0, 3)
  const more = done.length - shown.length
  return { title: `${title}: ${summary}`, body: [...shown, more > 0 && `and ${more} more`].filter(Boolean).join('\n') }
}
