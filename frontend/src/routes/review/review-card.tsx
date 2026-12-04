import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Link } from '@tanstack/react-router'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { ReviewItem, Video } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { NameFields } from '@/components/naming/name-fields'
import { NamePreview } from '@/components/naming/name-preview'
import { rememberNames } from '@/components/naming/recent'
import { useNameForm } from '@/components/naming/use-name-form'
import { Thumbnail } from '@/components/thumbnail'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { cn } from '@/lib/utils'
import { facts, verdictText } from './compare'

type Keep = 'new' | 'old' | 'both'

/** A decision, then a refetch of what it changed: the queue, the library, and (through the
 * live state) the Review badge. */
function useDecide(item: ReviewItem) {
  const queryClient = useQueryClient()
  return async (keep: Keep, fields?: { people: string; title: string; collection: string }) => {
    if (item.id == null) throw new Error('This file has no id yet')
    await endpoints.decide(item.id, keep, fields)
    toast.success(
      keep === 'new' ? 'Kept this one' : keep === 'old' ? "Kept the library's copy" : 'Kept both: the pipeline will file it',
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
    <Card>
      <CardHeader>
        <CardTitle className="break-words">{item.complete ? `${item.people.join(', ')} — ${item.title}` : item.title}</CardTitle>
        <CardDescription>{verdictText(item.reason)}</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3">
        <Side label="Waiting in review" video={item} other={copy} />
        <Side label="In the library" video={copy} other={item} link />
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        <ConfirmDialog
          trigger={
            // Trashing the library's copy is destructive: an outline trigger with a red icon,
            // the red is kept for the confirm. With no copy it's the card's main action.
            copy ? (
              <Button type="button" variant="outline">
                <Trash2 data-icon="inline-start" className="text-destructive" />
                Keep this one, trash the library's…
              </Button>
            ) : (
              <Button type="button">Put it in the library…</Button>
            )
          }
          title={copy ? "Keep this one and trash the library's?" : 'Put this file in the library?'}
          description={
            copy
              ? "The library's copy goes to the Trash. This file goes back to the library root, where the pipeline files it."
              : 'It goes back to the library root, where the pipeline files it.'
          }
          confirmLabel={copy ? 'Keep this one' : 'Put it in the library'}
          destructive={copy !== null}
          onConfirm={() => decide('new')}
        >
          <Preview keep={item} trash={copy} />
        </ConfirmDialog>
        {copy && (
          <ConfirmDialog
            trigger={
              <Button type="button" variant="outline">
                <Trash2 data-icon="inline-start" className="text-destructive" />
                Keep the library's, trash this one…
              </Button>
            }
            title="Keep the library's copy and trash this file?"
            description="This file goes to the Trash. The library's copy stays where it is."
            confirmLabel="Trash this one"
            destructive
            onConfirm={() => decide('old')}
          >
            <Preview keep={copy} trash={item} />
          </ConfirmDialog>
        )}
        {copy && <KeepBoth item={item} copy={copy} decide={decide} />}
      </CardFooter>
    </Card>
  )
}

/** What a decision keeps and what it sends to the Trash, by file name. */
function Preview({ keep, trash }: { keep: Video; trash: Video | null }) {
  return (
    <ItemGroup className="gap-2">
      <PreviewItem icon={Check} label="Keeps" video={keep} />
      {trash && <PreviewItem icon={Trash2} label="Trashes" video={trash} destructive />}
    </ItemGroup>
  )
}

function PreviewItem({ icon: Icon, label, video, destructive = false }: { icon: typeof Check; label: string; video: Video; destructive?: boolean }) {
  return (
    <Item role="listitem" variant="outline" size="xs">
      <ItemMedia variant="icon">
        <Icon className={cn(destructive && 'text-destructive')} aria-hidden />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemDescription className="text-xs">{label}</ItemDescription>
        <ItemTitle className="line-clamp-none font-normal break-all">{video.filename}</ItemTitle>
      </ItemContent>
    </Item>
  )
}

/** Keep both: the parked file is renamed so it's a video of its own (its match key must
 * differ from the library copy's, which the server checks too), then goes back for filing. */
function KeepBoth({ item, copy, decide }: { item: ReviewItem; copy: Video; decide: ReturnType<typeof useDecide> }) {
  const { values, edit, draft, basis, settled } = useNameForm(
    { people: item.people.join(', '), title: item.title, collection: item.collection },
    { path: item.path },
  )
  const submit = useMutation({
    mutationFn: async () => {
      if (!settled || !draft?.complete) throw new Error('Fill in the name first')
      // Naming the same people and title again is the same video to duplicate detection.
      if (draft.same_as.length > 0) {
        throw new Error("That name is the same video as one already in the library. Change the title or the people so it's a video of its own.")
      }
      await decide('both', values)
      rememberNames(draft)
    },
  })

  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline">
          Keep both…
        </Button>
      }
      title="Keep both videos?"
      description={`Give this copy a different title (or people) so it's a video of its own. The library's copy, ${copy.filename}, stays as it is.`}
      confirmLabel="Keep both"
      onConfirm={() => submit.mutateAsync()}
    >
      <form className="-mx-1 flex max-h-[45dvh] flex-col gap-4 overflow-y-auto px-1 py-1" autoComplete="off" aria-label="Name this copy" onSubmit={(e) => e.preventDefault()}>
        <NameFields idPrefix={`both-${item.id}`} values={values} onEdit={edit} draft={draft} basis={basis} />
        <NamePreview draft={draft} empty="Fill in at least one field" ext={`${item.tags.length ? ` [${item.tags.join(' ')}]` : ''}${/\.[^.]+$/.exec(item.filename)?.[0] ?? ''}`} />
      </form>
    </ConfirmDialog>
  )
}

function Side({ label, video, other, link = false }: { label: string; video: Video | null; other: Video | null; link?: boolean }) {
  if (!video) {
    return (
      <section aria-label={label} className="flex flex-col gap-2">
        <h3 className="text-muted-foreground text-xs font-medium uppercase">{label}</h3>
        <p className="text-muted-foreground text-sm">Not in the library any more.</p>
      </section>
    )
  }
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-muted-foreground text-xs font-medium uppercase">{label}</h3>
      <Thumbnail video={video} className="w-full" />
      <p className="text-sm font-medium break-all">{video.filename}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
        {facts(video, other).map((fact) => (
          <div key={fact.label} className="contents">
            <dt className="text-muted-foreground">{fact.label}</dt>
            {/* pre-line: the audio fact puts each track on a line of its own. */}
            <dd className={cn('min-w-0 break-words whitespace-pre-line', fact.better && 'font-medium')}>
              {fact.value}
              {fact.better && (
                <>
                  <Check className="ml-1 inline size-3 align-[-0.125em]" aria-hidden />
                  <span className="sr-only">(better)</span>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {link && video.id != null && (
        <Button size="xs" variant="link" className="self-start px-0" render={<Link to="/library" search={{ video: video.id }} />}>
          Open in the library
        </Button>
      )}
    </section>
  )
}
