import { memo } from 'react'
import { useDownload, useDownloadIds, useOverall, usePipeline } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

// One row per download, each subscribed to its own cache entry: a progress tick on one
// download re-renders that row only.
const DownloadRow = memo(function DownloadRow({ id }: { id: number }) {
  const row = useDownload(id)
  if (!row) return null
  return (
    <li className="flex flex-col gap-1 border-b py-3 last:border-0" data-testid={`download-${id}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-medium">{row.name || row.page_title || row.url}</span>
        <Badge variant={row.status === 'failed' ? 'destructive' : 'secondary'}>{row.status}</Badge>
      </div>
      {row.status === 'downloading' && (
        <div className="text-muted-foreground text-xs">
          {row.percent.toFixed(1)}% {row.speed} {row.eta && `· ETA ${row.eta}`}
        </div>
      )}
      {row.error && <div className="text-destructive text-xs">{row.error}</div>}
    </li>
  )
})

export function DownloadsPage() {
  const ids = useDownloadIds()
  const overall = useOverall()
  const pipeline = usePipeline()

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="text-xl font-semibold">Downloads</h1>
      <Card>
        <CardHeader>
          <CardTitle>Pipeline</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {pipeline === undefined ? (
            <Skeleton className="h-5 w-40" />
          ) : pipeline === null ? (
            'Download-only mode: nothing is encoded.'
          ) : (
            <>
              {pipeline.state}
              {pipeline.paused && ' (paused)'}
              {pipeline.current && ` — ${pipeline.current.file}`}
            </>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            Queue {overall && overall.total > 0 && `(${overall.done}/${overall.total})`}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {ids === undefined ? (
            <Skeleton className="h-16 w-full" />
          ) : ids.length === 0 ? (
            <p className="text-muted-foreground text-sm">Nothing downloading.</p>
          ) : (
            <ul>
              {ids.map((id) => (
                <DownloadRow key={id} id={id} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <p className="text-muted-foreground text-xs">
        Left for step 3: the add form with naming, bulk paste, pipeline controls, row actions.
      </p>
    </div>
  )
}
