import { useMutation } from '@tanstack/react-query'
import { HardDrive } from 'lucide-react'
import { endpoints } from '@/api/endpoints'
import type { MergeJob, Pipeline, RecentFile } from '@/api/models'
import { usePipeline } from '@/api/queries'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { clockTime, humanTimeLeft } from '@/lib/format'

const STATE_TEXT: Record<string, string> = {
  starting: 'starting',
  scanning: 'scanning',
  encoding: 'encoding',
  idle: 'idle',
  paused: 'paused',
  outside_hours: 'outside hours',
  high_load: 'high load',
  disk_missing: 'disk missing',
}
const RESULT_TEXT: Record<string, string> = {
  sorted: 'sorted',
  review: 'to review',
  awaiting_trip: 'no collection',
  skipped: 'skipped',
  failed: 'failed',
  stopped: 'stopped',
  'dry-run': 'dry run',
}
const MERGE_TEXT: Record<MergeJob['state'], string> = {
  queued: 'waiting',
  running: 'merging',
  done: 'merged',
  failed: 'failed',
  unverified: 'not confirmed',
  stopped: 'stopped',
  discarded: 'discarded',
}

function nextLine(p: Pipeline): string {
  if (p.waiting.length) {
    const more = p.waiting.length > 3 ? ` and ${p.waiting.length - 3} more` : ''
    return `Next: ${p.waiting.slice(0, 3).join(', ')}${more}`
  }
  if (p.state === 'idle' && p.next_poll) return `Watching the library root; next look at ${clockTime(p.next_poll)}.`
  if (p.state === 'outside_hours') return `Encodes only start inside ${p.detail}.`
  if (p.state === 'high_load') return `Waiting for the load average to drop below ${p.detail}.`
  if (p.state === 'paused') return 'Paused. New files wait in the library root until you resume.'
  return ''
}

/** The encode pipeline: its state, the file being encoded, what's next, merges, recent
 * results, and Pause / Stop now / Resume. Hidden in download-only mode (no pipeline). */
export function PipelinePanel() {
  const p = usePipeline()
  const control = useMutation({ mutationFn: (call: () => Promise<unknown>) => call() })
  if (p === undefined) return <Skeleton className="h-32 w-full" />
  if (p === null) return null

  const cur = p.current
  const state = p.paused && p.state === 'encoding' ? 'pausing after this file' : (STATE_TEXT[p.state] ?? p.state)
  const line = nextLine(p)
  const settings = [
    p.settings.interval != null && `every ${p.settings.interval}s`,
    p.settings.gpu && `encoder ${p.settings.gpu}`,
    p.settings.hours && `hours ${p.settings.hours}`,
    p.settings.max_load != null && `max load ${p.settings.max_load}`,
  ].filter(Boolean)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Encoding <Badge variant={p.state === 'disk_missing' ? 'destructive' : 'secondary'}>{state}</Badge>
        </CardTitle>
        <CardAction className="flex gap-1.5">
          {!p.paused && (
            <Button size="sm" variant="outline" disabled={control.isPending} onClick={() => control.mutate(endpoints.pipeline.pause)}>
              Pause
            </Button>
          )}
          {!(p.paused && !cur) && (
            <ConfirmDialog
              trigger={<Button size="sm" variant="outline">Stop now</Button>}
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
              Resume
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {p.state === 'disk_missing' && (
          <Alert variant="destructive">
            <HardDrive />
            <AlertDescription>
              {p.detail} isn't there. Is the library's disk connected? Nothing is synced or encoded until it's back.
            </AlertDescription>
          </Alert>
        )}
        {cur && (
          <div className="flex flex-col gap-1.5">
            <div className="font-medium break-words">{cur.file}</div>
            <div className="text-muted-foreground text-xs">
              {cur.step === 'encoding' ? `${cur.preset} · ${cur.encoder}` : 'checking the file…'}
            </div>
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
          </div>
        )}
        {line && <p className="text-muted-foreground">{line}</p>}
        {p.merges.length > 0 && (
          <ul className="divide-y">
            {p.merges.map((m) => (
              <MergeRow key={m.id} merge={m} />
            ))}
          </ul>
        )}
        {p.recent.length > 0 && (
          <ul className="flex flex-col gap-1" aria-label="Recent results">
            {p.recent.slice(0, 8).map((r) => (
              <RecentRow key={`${r.at}-${r.file}`} result={r} />
            ))}
          </ul>
        )}
        {settings.length > 0 && <p className="text-muted-foreground text-xs">{settings.join(' · ')}</p>}
      </CardContent>
    </Card>
  )
}

function RecentRow({ result: r }: { result: RecentFile }) {
  return (
    <li className="flex items-center gap-2 text-xs" title={[r.file, r.reason].filter(Boolean).join(' — ')}>
      <Badge variant={r.status === 'failed' ? 'destructive' : 'outline'}>{RESULT_TEXT[r.status] ?? r.status}</Badge>
      <span className="min-w-0 flex-1 truncate">{r.path || r.file}</span>
      <span className="text-muted-foreground tabular-nums">{clockTime(r.at)}</span>
    </li>
  )
}

function MergeRow({ merge: m }: { merge: MergeJob }) {
  const act = useMutation({ mutationFn: (call: () => Promise<unknown>) => call() })
  return (
    <li className="flex flex-col gap-1 py-2">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 font-medium break-words">
          Merge {m.paths.length} parts → {m.name}
        </span>
        <Badge variant={m.state === 'failed' ? 'destructive' : 'secondary'}>{MERGE_TEXT[m.state]}</Badge>
      </div>
      {m.detail && <div className="text-muted-foreground text-xs break-words">{m.detail}</div>}
      <div className="flex justify-end gap-1.5">
        {m.state === 'unverified' && (
          <ConfirmDialog
            trigger={<Button size="sm" variant="outline">Discard the join</Button>}
            title="Discard the joined file?"
            description="Its length couldn't be confirmed, so the parts were kept. The joined file goes to the Trash; the parts stay where they are."
            confirmLabel="Discard"
            destructive
            onConfirm={() => endpoints.merge.discard(m.id)}
          >
            {m.output && <p className="text-sm break-all">{m.output}</p>}
          </ConfirmDialog>
        )}
        {m.state !== 'queued' && m.state !== 'running' && (
          <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate(() => endpoints.merge.forget(m.id))}>
            Dismiss
          </Button>
        )}
      </div>
    </li>
  )
}
