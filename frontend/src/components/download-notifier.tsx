import { useEffect, useRef } from 'react'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { useTellFinished } from '@/hooks/use-tell-finished'
import { inOneTab, notifySettings, readySound } from '@/lib/notify'
import { watchQueue, type WatchedRow } from '@/lib/queue-watch'

const rowsOf = (s: State): WatchedRow[] =>
  s.downloads.map((d) => ({ id: d.id, status: d.status, name: d.name || d.page_title || d.url }))

/** Watches the download queue and tells when it finishes, where that's switched on (Settings →
 * Downloads); mounted once in the app shell, it renders nothing. */
export function DownloadNotifier() {
  const rows = useLiveSelect(rowsOf)
  const watch = useRef<ReturnType<typeof watchQueue>>(undefined)
  const tell = useTellFinished()
  useEffect(readySound, [])
  useEffect(() => {
    if (!rows) return
    watch.current ??= watchQueue()
    const finished = watch.current(rows)
    if (finished && notifySettings().on) inOneTab(() => tell(finished))
  }, [rows, tell])
  return null
}
