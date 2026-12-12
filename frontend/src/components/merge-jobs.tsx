import { useMutation } from '@tanstack/react-query'
import { EllipsisVertical, Trash2 } from 'lucide-react'
import { endpoints } from '@/api/endpoints'
import type { MergeJob } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CollapsibleList } from '@/components/collapsible-list'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'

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
 * length couldn't be confirmed, Discard the join… (Dismiss in its ⋯ menu); finished ones can be
 * dismissed. */
export function MergeJobs({ merges }: { merges: MergeJob[] }) {
  if (merges.length === 0) return null
  return (
    <CollapsibleList
      items={merges}
      label="Merges"
      filterText={(m) => m.name}
      render={(m) => <MergeRow key={m.id} merge={m} />}
    />
  )
}

function MergeRow({ merge: m }: { merge: MergeJob }) {
  const act = useMutation({ mutationFn: (call: () => Promise<unknown>) => call() })
  const finished = m.state !== 'queued' && m.state !== 'running'
  const dismiss = () => act.mutate(() => endpoints.merge.forget(m.id))
  return (
    <Item variant="outline" size="sm" role="listitem">
      <ItemContent className="min-w-0 max-sm:basis-full">
        <ItemTitle className="line-clamp-none break-words">
          Merge {m.paths.length} parts → {m.name}
        </ItemTitle>
        {m.detail && <ItemDescription className="line-clamp-none text-xs break-words">{m.detail}</ItemDescription>}
      </ItemContent>
      {/* The row's one visible action, with the rest in its ⋯ menu. */}
      <ItemActions className="max-sm:w-full max-sm:justify-end">
        <Badge variant={m.state === 'failed' ? 'destructive' : 'secondary'}>{MERGE_TEXT[m.state]}</Badge>
        {m.state === 'unverified' ? (
          <>
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="outline">
                  <Trash2 data-icon="inline-start" className="text-destructive" />
                  Discard the join…
                </Button>
              }
              title="Discard the joined file?"
              description="Its length couldn't be confirmed, so the parts were kept. The joined file goes to the Trash; the parts stay where they are."
              confirmLabel="Discard"
              destructive
              onConfirm={() => endpoints.merge.discard(m.id)}
            >
              {m.output && <p className="text-sm break-all">{m.output}</p>}
            </ConfirmDialog>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="More actions" />}>
                <EllipsisVertical />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={act.isPending} onClick={dismiss}>
                  Dismiss
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          finished && (
            <Button size="sm" variant="ghost" disabled={act.isPending} onClick={dismiss}>
              Dismiss
            </Button>
          )
        )}
      </ItemActions>
    </Item>
  )
}
