import { useMutation } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import type { MergeJob } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const MERGE_TEXT: Record<MergeJob['state'], string> = {
  queued: 'waiting',
  running: 'merging',
  done: 'merged',
  failed: 'failed',
  unverified: 'not confirmed',
  stopped: 'stopped',
  discarded: 'discarded',
}

/** The merges clipvault has queued or run (live state): their progress, and for a join whose
 * length couldn't be confirmed, Discard the join; finished ones can be dismissed. */
export function MergeJobs({ merges }: { merges: MergeJob[] }) {
  if (merges.length === 0) return null
  return (
    <ul className="divide-y" aria-label="Merges">
      {merges.map((m) => (
        <MergeRow key={m.id} merge={m} />
      ))}
    </ul>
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
