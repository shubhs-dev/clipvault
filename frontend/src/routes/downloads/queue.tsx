import { useMutation } from '@tanstack/react-query'
import { memo } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import type { DownloadRow, DownloadStatus } from '@/api/models'
import { useDownload, useLiveSelect } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { groupDownloads } from './state'

const STATUS_TEXT: Record<DownloadStatus, string> = {
  naming: 'needs a name',
  queued: 'queued',
  downloading: 'downloading',
  downloaded: 'downloaded',
  imported: 'in library',
  failed: 'failed',
  cancelled: 'cancelled',
}

interface QueueProps {
  onName: (row: DownloadRow) => void
}

export function Queue({ onName }: QueueProps) {
  const groups = useLiveSelect(groupDownloads)
  const clear = useMutation({ mutationFn: endpoints.downloads.clear })
  const importWaiting = useMutation({
    mutationFn: endpoints.downloads.importWaiting,
    onSuccess: ({ moved, problems }) => {
      if (problems.length) toast.error(`Moved ${moved}; ${problems.join('; ')}`)
      else toast.success(`Moved ${moved} into the library`)
    },
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Downloads</CardTitle>
        <CardAction>
          <Button variant="ghost" size="sm" disabled={clear.isPending} onClick={() => clear.mutate()}>
            Clear finished
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {groups === undefined ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            <Group title="Needs a name" ids={groups.naming} onName={onName} />
            <Group
              title="In progress"
              ids={groups.active}
              onName={onName}
              empty="Nothing downloading. Paste a link to start."
            />
            <Group
              title="Waiting to go into the library"
              ids={groups.waiting}
              onName={onName}
              hint={
                groups.downloadOnly
                  ? `Saved in ${groups.target}. Move them once the library has room.`
                  : "These couldn't be moved into the library root, usually because a file of that name is already there."
              }
              action={
                <Button size="sm" disabled={importWaiting.isPending} onClick={() => importWaiting.mutate()}>
                  Move {groups.waiting.length} into library
                </Button>
              }
            />
            <Group title="Failed" ids={groups.failed} onName={onName} />
            <Group title="Finished" ids={groups.done} onName={onName} />
          </>
        )}
      </CardContent>
    </Card>
  )
}

interface GroupProps {
  title: string
  ids: number[]
  onName: (row: DownloadRow) => void
  empty?: string
  hint?: string
  action?: React.ReactNode
}

function Group({ title, ids, onName, empty, hint, action }: GroupProps) {
  if (ids.length === 0 && !empty) return null
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{title}</h3>
        {ids.length > 0 && action}
      </div>
      {hint && ids.length > 0 && <p className="text-muted-foreground text-xs">{hint}</p>}
      {ids.length === 0 ? (
        <p className="text-muted-foreground text-sm">{empty}</p>
      ) : (
        <ul className="divide-y">
          {ids.map((id) => (
            <DownloadItem key={id} id={id} onName={onName} />
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * One download, subscribed to its own cache entry: a progress tick re-renders this row only,
 * and in place. Its buttons are the same elements from one update to the next (a button
 * replaced between mousedown and mouseup gets no click), and act on the row's latest data.
 */
export const DownloadItem = memo(function DownloadItem({
  id,
  onName,
}: {
  id: number
  onName: (row: DownloadRow) => void
}) {
  const row = useDownload(id)
  const act = useMutation({ mutationFn: (call: () => Promise<unknown>) => call() })
  if (!row) return null

  const name =
    row.status === 'naming'
      ? row.page_title || (row.fetching ? 'Fetching title…' : row.url)
      : row.name || "Named after the video's own title"
  const sub =
    row.status === 'imported' && row.library_path
      ? row.library_path
      : row.status === 'downloaded' && row.file
        ? row.file
        : row.url
  const active = row.status === 'downloading' || row.status === 'queued'
  const stats =
    row.status === 'downloading'
      ? [`${row.percent.toFixed(1)}%`, row.speed, row.eta && `ETA ${row.eta}`].filter(Boolean).join(' · ')
      : ''

  return (
    <li className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0" data-testid={`download-${id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium break-words">{name}</div>
          <div className="text-muted-foreground truncate text-xs" title={sub}>
            {sub}
          </div>
        </div>
        <Badge variant={row.status === 'failed' ? 'destructive' : row.status === 'naming' ? 'default' : 'secondary'}>
          {STATUS_TEXT[row.status]}
        </Badge>
      </div>
      {active && <Progress value={row.percent} aria-label={`${name}: downloaded`} />}
      {stats && <div className="text-muted-foreground text-xs tabular-nums">{stats}</div>}
      {row.error && <div className="text-destructive text-xs break-words">{row.error}</div>}
      <div className="flex flex-wrap justify-end gap-1.5">
        {row.status === 'naming' && (
          <Button size="sm" onClick={() => onName(row)}>
            Name
          </Button>
        )}
        {active && (
          <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate(() => endpoints.downloads.cancel(id))}>
            Cancel
          </Button>
        )}
        {(row.status === 'failed' || row.status === 'cancelled') && (
          <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate(() => endpoints.downloads.retry(id))}>
            Retry
          </Button>
        )}
        {!active && (
          <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate(() => endpoints.downloads.remove(id))}>
            Remove
          </Button>
        )}
      </div>
    </li>
  )
})
