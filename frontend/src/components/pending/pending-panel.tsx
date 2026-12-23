import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Clock, X } from 'lucide-react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { State } from '@/api/models'
import { useLiveSelect, usePending } from '@/api/queries'
import { Hint } from '@/components/hint'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { diskProblem } from '@/lib/storage'
import { PendingList } from './pending-list'

const edits = (n: number) => `${n} pending ${n === 1 ? 'edit' : 'edits'}`

/** Why the list can't be applied yet; '' when it can. */
const waitingFor = (s: State) =>
  diskProblem(s.library_disk) || (s.storage?.conflict ? "The database's copies disagree: keep one of them first." : '')

/** The edits made while the library's disk was away: each can be taken off, and Apply carries
 * them out once the disk is back. Nothing while there are none. */
export function PendingPanel() {
  const pending = usePending().data ?? []
  const waiting = useLiveSelect(waitingFor)
  const queryClient = useQueryClient()
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.pendingAll }),
      queryClient.invalidateQueries({ queryKey: keys.libraryAll }),
      queryClient.invalidateQueries({ queryKey: keys.review }),
    ])
  const apply = useMutation({
    mutationFn: endpoints.pending.apply,
    onSuccess: ({ applied, failed }) => {
      if (failed) toast.error(`Applied ${applied}; ${failed} couldn't be, and stayed in the list with the reason`)
      else toast.success(`Applied ${edits(applied)}`)
    },
    onSettled: refresh,
  })
  const remove = useMutation({ mutationFn: endpoints.pending.remove, onSettled: refresh })
  if (pending.length === 0) return null

  return (
    <Card role="region" aria-label="Pending edits" size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock className="size-4" aria-hidden />
          {edits(pending.length)}
        </CardTitle>
        <CardDescription>
          {waiting ? `${waiting} Nothing changes until you apply these.` : 'Nothing changes until you apply these.'}
        </CardDescription>
        <CardAction>
          <Button type="button" size="sm" disabled={!!waiting || apply.isPending} onClick={() => apply.mutate()}>
            {apply.isPending && <Spinner data-icon="inline-start" />}
            Apply
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <PendingList
          edits={pending}
          label="Pending edits"
          action={(e) => (
            <Hint label="Remove from the list">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove the pending edit of ${e.videos[0]?.filename}`}
                disabled={apply.isPending || remove.isPending}
                onClick={() => remove.mutate(e.id)}
              >
                <X />
              </Button>
            </Hint>
          )}
        />
      </CardContent>
    </Card>
  )
}
