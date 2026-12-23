import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { ReviewItem, Video } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { COPY_CARD, KEEP_ALL, KEEP_ONE } from '@/components/copies/card-keys'
import { CopyCompare } from '@/components/copies/copy-compare'
import { KeepOnly, KeepPreview } from '@/components/copies/keep-only'
import { NamingSection } from '@/components/naming/naming-section'
import { rememberNames } from '@/components/naming/recent'
import { useNaming } from '@/components/naming/use-naming'
import { toastQueued } from '@/components/pending/describe'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { verdictText } from './verdict'

type Keep = 'new' | 'old' | 'both'

/** A decision, then a refetch of what it changed: the queue, the library, and (through the
 * live state) the Review badge. */
function useDecide(item: ReviewItem) {
  const queryClient = useQueryClient()
  return async (keep: Keep, drop: number[], fields?: { people: string; title: string; collection: string }) => {
    if (item.id == null) throw new Error('This file has no id yet')
    const { queued } = await endpoints.decide(item.id, keep, fields, drop)
    if (queued) toastQueued(keep === 'new' ? 'Keep this one' : keep === 'old' ? "Keep the library's copy" : 'Keep both')
    else
      toast.success(
        keep === 'new'
          ? 'Kept this one'
          : keep === 'old'
            ? "Kept the library's copy"
            : 'Kept both: the pipeline will file it',
      )
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.review }),
      queryClient.invalidateQueries({ queryKey: keys.libraryAll }),
    ])
  }
}

/**
 * One parked file next to the library copy it was compared with, and the three ways to settle
 * it: keep this one (trash the library's), keep the library's (trash this), or keep both
 * under different names. Each asks first, showing what goes to the Trash and what stays.
 */
export function ReviewCard({ item }: { item: ReviewItem }) {
  const copy = item.library_copy
  const decide = useDecide(item)

  return (
    <Card
      role="region"
      aria-label={item.title}
      {...COPY_CARD}
      className="focus-within:ring-ring scroll-mt-16 outline-none focus-within:ring-2 dark:focus-within:ring-ring"
    >
      <CardHeader>
        <CardTitle className="break-words">
          {item.complete ? `${item.people.join(', ')} — ${item.title}` : item.title}
        </CardTitle>
        <CardDescription>{verdictText(item.reason)}</CardDescription>
      </CardHeader>
      <CardContent>
        {copy ? (
          <CopyCompare
            copies={[
              {
                label: 'Waiting in review',
                video: item,
                action: (
                  <KeepOnly
                    keep={item}
                    trash={[copy]}
                    kept="This file goes back to the library root, where the pipeline files it."
                    onConfirm={(drop) => decide('new', drop)}
                  />
                ),
              },
              {
                label: 'In the library',
                video: copy,
                link: copy.id != null && (
                  <Button
                    size="xs"
                    variant="link"
                    className="self-start px-0"
                    nativeButton={false}
                    render={<Link to="/library" search={{ video: copy.id }} />}
                  >
                    Open in the library
                  </Button>
                ),
                action: <KeepOnly keep={copy} trash={[item]} onConfirm={(drop) => decide('old', drop)} />,
              },
            ]}
            judgement={item.judgement}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-muted-foreground text-sm">The library's copy isn't there any more.</p>
            <CopyCompare copies={[{ label: 'Waiting in review', video: item }]} judgement={null} />
          </div>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {copy ? (
          <KeepBoth item={item} copy={copy} decide={decide} />
        ) : (
          <ConfirmDialog
            trigger={
              <Button type="button" {...KEEP_ONE}>
                Put it in the library…
              </Button>
            }
            title="Put this file in the library?"
            description="It goes back to the library root, where the pipeline files it."
            confirmLabel="Put it in the library"
            onConfirm={(drop) => decide('new', drop)}
          >
            <KeepPreview keep={item} trash={[]} />
          </ConfirmDialog>
        )}
      </CardFooter>
    </Card>
  )
}

/** Keep both: the parked file is renamed so it's a video of its own (its match key must
 * differ from the library copy's, which the server checks too), then goes back for filing. */
function KeepBoth({ item, copy, decide }: { item: ReviewItem; copy: Video; decide: ReturnType<typeof useDecide> }) {
  const naming = useNaming({
    initial: { people: item.people.join(', '), title: item.title, collection: item.collection },
    fill: 'unknown',
    path: item.path,
  })
  const { values, draft, settled } = naming
  const submit = useMutation({
    mutationFn: async (drop: number[]) => {
      if (!settled || !draft?.complete) throw new Error('Fill in the name first')
      // Naming the same people and title again is the same video to duplicate detection.
      if (draft.same_as.length > 0) {
        throw new Error(
          "That name is the same video as one already in the library. Change the title or the people so it's a video of its own.",
        )
      }
      await decide('both', drop, values)
      rememberNames(draft)
    },
    meta: { quiet: true }, // the dialog shows it
  })

  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline" {...KEEP_ALL}>
          Keep both…
        </Button>
      }
      title="Keep both videos?"
      description={`Give this copy a different title (or people) so it's a video of its own. The library's copy, ${copy.filename}, stays as it is.`}
      confirmLabel="Keep both"
      onConfirm={(drop) => submit.mutateAsync(drop)}
    >
      <form
        className="-mx-1 flex max-h-[45dvh] flex-col gap-4 overflow-y-auto px-1 py-1"
        autoComplete="off"
        aria-label="Name this copy"
        onSubmit={(e) => e.preventDefault()}
      >
        <NamingSection
          naming={naming}
          idPrefix={`both-${item.id}`}
          preview={{
            empty: 'Fill in at least one field',
            ext: `${item.tags.length ? ` [${item.tags.join(' ')}]` : ''}${/\.[^.]+$/.exec(item.filename)?.[0] ?? ''}`,
          }}
        />
      </form>
    </ConfirmDialog>
  )
}
