import { useMutation } from '@tanstack/react-query'
import { Clapperboard, EllipsisVertical, HardDrive, OctagonX, Pause, Play } from 'lucide-react'
import { endpoints } from '@/api/endpoints'
import type { MoveTo, Pipeline, RecentFile } from '@/api/models'
import { CollapsibleList } from '@/components/collapsible-list'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ContextMoveItems, DropdownMoveItems } from '@/components/move-items'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemTitle } from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { clockTime, humanSize, humanTimeLeft } from '@/lib/format'
import { encodingAway, savedPercent } from './format'

const RESULT_TEXT: Record<string, string> = {
  sorted: 'sorted',
  review: 'to review',
  awaiting_trip: 'no collection',
  skipped: 'skipped',
  failed: 'failed',
  stopped: 'stopped',
  'dry-run': 'dry run',
  encoded: 'encoded on this Mac',
}
function nextLine(p: Pipeline): string {
  if (p.state === 'idle' && p.next_poll) return `Watching the library root; next look at ${clockTime(p.next_poll)}.`
  if (p.state === 'outside_hours') return `Encodes only start inside ${p.detail}.`
  if (p.state === 'high_load') return `Waiting for the load average to drop below ${p.detail}.`
  if (p.state === 'paused') return 'Paused. New files wait in the library root until you resume.'
  return ''
}

/** Pause / Stop now / Resume: the Now tab's toolbar. */
export function PipelineControls({ pipeline: p }: { pipeline: Pipeline }) {
  const control = useMutation({ mutationFn: (call: () => Promise<unknown>) => call() })
  const cur = p.current
  return (
    <>
      {!p.paused && (
        <Button
          size="sm"
          variant="outline"
          disabled={control.isPending}
          onClick={() => control.mutate(endpoints.pipeline.pause)}
        >
          <Pause data-icon="inline-start" />
          Pause
        </Button>
      )}
      {!(p.paused && !cur) && (
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="outline">
              <OctagonX data-icon="inline-start" className="text-destructive" />
              Stop now…
            </Button>
          }
          title="Stop encoding now?"
          description="The current encode stops and its file is left as it was; nothing else starts until you resume."
          confirmLabel="Stop now"
          destructive
          onConfirm={endpoints.pipeline.stop}
        >
          {cur && (
            <p className="text-sm break-words">
              Encoding <span className="font-medium">{cur.file}</span>
              {cur.step === 'encoding' && ` (${cur.percent.toFixed(0)}%)`}
            </p>
          )}
        </ConfirmDialog>
      )}
      {p.paused && (
        <Button size="sm" disabled={control.isPending} onClick={() => control.mutate(endpoints.pipeline.resume)}>
          <Play data-icon="inline-start" />
          Resume
        </Button>
      )}
    </>
  )
}

/** The Now tab: a missing disk, the file being encoded, what's next and the pipeline's
 * settings; an empty state while nothing is encoding. */
export function PipelineNow({ pipeline: p }: { pipeline: Pipeline }) {
  const cur = p.current
  const line = nextLine(p)
  const settings = [
    p.settings.interval != null && `every ${p.settings.interval}s`,
    p.settings.gpu && `encoder ${p.settings.gpu}`,
    p.settings.hours && `hours ${p.settings.hours}`,
    p.settings.max_load != null && `max load ${p.settings.max_load}`,
  ].filter(Boolean)
  const settingsLine = settings.length > 0 && <p className="text-muted-foreground text-xs">{settings.join(' · ')}</p>

  return (
    <div className="flex flex-col gap-3 text-sm">
      {p.state === 'disk_missing' && (
        <Alert variant="destructive">
          <HardDrive />
          <AlertDescription>
            {p.detail} isn't there. Is the library's disk connected? Nothing is synced or encoded until it's back.
          </AlertDescription>
        </Alert>
      )}
      {encodingAway(p) && (
        <Alert>
          <HardDrive />
          <AlertDescription>
            The library's disk is away, so these are downloads waiting in the download folder on this Mac. They're filed
            once you move them into the library.
          </AlertDescription>
        </Alert>
      )}
      {cur ? (
        <Item variant="outline">
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-none break-words">{cur.file}</ItemTitle>
            <ItemDescription className="text-xs">
              {cur.step === 'encoding' ? `${cur.preset} · ${cur.encoder}` : 'checking the file…'}
            </ItemDescription>
          </ItemContent>
          <ItemFooter className="flex-col items-stretch gap-1.5">
            <Progress value={cur.percent} aria-label={`Encoding ${cur.file}`} />
            <div className="text-muted-foreground text-xs tabular-nums">
              {[
                cur.step === 'encoding' && `${cur.percent.toFixed(1)}%`,
                cur.eta != null && `${humanTimeLeft(cur.eta)} left`,
                p.batch_total > 1 && `file ${p.batch_done + 1} of ${p.batch_total}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
            {line && <p className="text-muted-foreground mt-1.5">{line}</p>}
            {settingsLine}
          </ItemFooter>
        </Item>
      ) : (
        p.state !== 'disk_missing' && (
          <EmptyState icon={Clapperboard} title="Nothing encoding" description={line || undefined}>
            {settingsLine}
          </EmptyState>
        )
      )}
      {p.waiting.length > 0 && <UpNext waiting={p.waiting} />}
    </div>
  )
}

/** The whole queue of files waiting to be encoded, in the order they'll run. */
function UpNext({ waiting }: { waiting: string[] }) {
  const move = useMutation({
    mutationFn: ({ file, to }: { file: string; to: MoveTo }) => endpoints.pipeline.move(file, to),
  })
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-muted-foreground text-xs font-medium">Up next ({waiting.length})</h3>
      <CollapsibleList
        items={waiting}
        label="Up next"
        filterText={(file) => file}
        render={(file, i) => {
          const place = { index: i, count: waiting.length }
          const onMove = (to: MoveTo) => move.mutate({ file, to })
          return (
            <ContextMenu key={file}>
              <ContextMenuTrigger render={<Item variant="outline" size="sm" role="listitem" />}>
                <ItemContent className="min-w-0">
                  <ItemTitle className="line-clamp-none break-words">{file}</ItemTitle>
                </ItemContent>
                <ItemActions className="text-muted-foreground text-xs tabular-nums">
                  #{i + 1}
                  {waiting.length > 1 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={<Button size="icon-sm" variant="ghost" aria-label={`Move ${file}`} />}
                      >
                        <EllipsisVertical />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMoveItems place={place} onMove={onMove} disabled={move.isPending} />
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </ItemActions>
              </ContextMenuTrigger>
              {waiting.length > 1 && (
                <ContextMenuContent className="w-48">
                  <ContextMoveItems place={place} onMove={onMove} disabled={move.isPending} />
                </ContextMenuContent>
              )}
            </ContextMenu>
          )
        }}
      />
    </section>
  )
}

/** The files the pipeline finished (the server keeps the last 30), newest first: what became of
 * each, its size before and after, where it went, and why it failed. */
export function RecentResults({ recent }: { recent: RecentFile[] }) {
  return (
    <div className="rounded-xl border">
      <Table aria-label="Recent results">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">File</TableHead>
            <TableHead>Result</TableHead>
            <TableHead className="text-right">Size</TableHead>
            <TableHead className="text-right">Saved</TableHead>
            <TableHead className="hidden md:table-cell">Saved in</TableHead>
            <TableHead className="pr-4 text-right">Time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {recent.map((r) => (
            <RecentRow key={`${r.at}-${r.file}`} result={r} />
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function RecentRow({ result: r }: { result: RecentFile }) {
  const size = r.original_size
    ? r.compressed_size
      ? `${humanSize(r.original_size)} → ${humanSize(r.compressed_size)}`
      : humanSize(r.original_size)
    : ''
  return (
    <TableRow>
      <TableCell className="max-w-72 min-w-44 pl-4 whitespace-normal">
        <div className="font-medium break-words">{r.file}</div>
        {r.path && <div className="text-muted-foreground text-xs break-all md:hidden">{r.path}</div>}
        {r.reason && <div className="text-muted-foreground text-xs break-words">{r.reason}</div>}
      </TableCell>
      <TableCell>
        <Badge variant={r.status === 'failed' ? 'destructive' : 'outline'}>{RESULT_TEXT[r.status] ?? r.status}</Badge>
      </TableCell>
      <TableCell className="text-right tabular-nums">{size || '—'}</TableCell>
      <TableCell className="text-right tabular-nums">{savedPercent(r) || '—'}</TableCell>
      <TableCell className="text-muted-foreground hidden max-w-72 text-xs whitespace-normal break-all md:table-cell">
        {r.path || '—'}
      </TableCell>
      <TableCell className="text-muted-foreground pr-4 text-right tabular-nums">{clockTime(r.at)}</TableCell>
    </TableRow>
  )
}
