import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Info, Plus, OctagonX, TriangleAlert, CircleCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { MergeNote, Video } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { NameFields } from '@/components/naming/name-fields'
import { NamePreview } from '@/components/naming/name-preview'
import { rememberNames } from '@/components/naming/recent'
import { useNameForm } from '@/components/naming/use-name-form'
import { Thumbnail } from '@/components/thumbnail'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Skeleton } from '@/components/ui/skeleton'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { humanDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { isPart, partLabel } from './helpers'

/** What to merge: the videos in the order to join them, and the part numbers known to be
 * missing (merging without them needs saying so). */
export interface MergeRequest {
  members: Video[]
  gaps: number[]
}

interface MergeDialogProps {
  request: MergeRequest
  onClose: () => void
  /** The merge was queued (the dialog closes too). */
  onQueued?: () => void
}

const idsOf = (videos: Video[]) => videos.flatMap((v) => v.id ?? [])

/**
 * The merge screen: the parts in join order (tick, reorder, add), what clipvault would have
 * to do for them (the notes come from concatvid's own checks), the name of the joined file,
 * and a confirmation. clipvault never joins anything itself: it queues the merge, which runs
 * between encodes.
 */
export function MergeDialog({ request, onClose, onQueued }: MergeDialogProps) {
  const ids = idsOf(request.members)
  const first = useQuery({ queryKey: keys.mergePlan(ids), queryFn: () => endpoints.mergePlan(ids) })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* Wide, in two columns from md; the body scrolls between a fixed header and footer, so
          Merge stays in view. */}
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 sm:max-w-2xl md:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Merge videos</DialogTitle>
          <DialogDescription>
            Joins the ticked videos, in this order, into one file. The parts go to the Trash only after the join checks out.
          </DialogDescription>
        </DialogHeader>
        {first.data ? (
          <MergeForm request={request} initialName={first.data.name} onClose={onClose} onQueued={onQueued} />
        ) : first.error ? (
          <p className="text-destructive text-sm">{first.error.message}</p>
        ) : (
          <Skeleton className="h-48 w-full shrink-0" />
        )}
      </DialogContent>
    </Dialog>
  )
}

interface Part {
  video: Video
  include: boolean
}

function MergeForm({
  request,
  initialName,
  onClose,
  onQueued,
}: {
  request: MergeRequest
  initialName: { people: string; title: string; collection: string }
  onClose: () => void
  onQueued?: () => void
}) {
  const queryClient = useQueryClient()
  const [items, setItems] = useState<Part[]>(() => request.members.map((video) => ({ video, include: true })))
  const [gapOk, setGapOk] = useState(false)
  const ids = idsOf(items.filter((i) => i.include).map((i) => i.video))

  const plan = useQuery({
    queryKey: keys.mergePlan(ids),
    queryFn: () => endpoints.mergePlan(ids),
    enabled: ids.length >= 2,
    placeholderData: keepPreviousData,
  })
  const { values, edit, draft, basis, settled } = useNameForm(initialName)

  const move = (from: number, to: number) =>
    setItems((list) => {
      if (to < 0 || to >= list.length) return list
      const next = [...list]
      next.splice(to, 0, ...next.splice(from, 1))
      return next
    })
  const toggle = (index: number, include: boolean) =>
    setItems((list) => list.map((item, i) => (i === index ? { ...item, include } : item)))

  const gaps = request.gaps
  const blocking = ids.length < 2 || plan.data?.blocking !== false || plan.isPlaceholderData
  const ready = !blocking && Boolean(draft?.complete) && settled && (gaps.length === 0 || gapOk)

  const queue = () =>
    endpoints.queueMerge({ ids, ...values }).then(() => {
      rememberNames(draft)
      toast.success('Merge queued: it runs between encodes')
      void queryClient.invalidateQueries({ queryKey: keys.libraryAll })
      onQueued?.()
      onClose()
    })

  return (
    <>
      <div className="-mx-6 grid min-h-0 flex-1 gap-6 overflow-y-auto px-6 pb-1 md:grid-cols-2">
        <section aria-label="Parts" className="flex min-w-0 flex-col gap-4">
          <ItemGroup aria-label="Parts to join" className="gap-2">
            {items.map((item, index) => (
              <Item
                key={item.video.path}
                role="listitem"
                variant="outline"
                size="xs"
                className={cn('flex-nowrap', !item.include && 'opacity-50')}
              >
                <Checkbox
                  checked={item.include}
                  onCheckedChange={(checked) => toggle(index, checked)}
                  aria-label={`Include ${item.video.filename}`}
                />
                <ItemMedia>
                  <Thumbnail video={item.video} still className="w-16" />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="line-clamp-2 break-words">{item.video.filename}</ItemTitle>
                  <ItemDescription className="truncate text-xs">
                    {[
                      isPart(item.video) ? partLabel(item.video) : '',
                      item.video.resolution,
                      item.video.duration ? humanDuration(item.video.duration) : '',
                      item.video.folder === '.' ? 'library root' : item.video.folder,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </ItemDescription>
                </ItemContent>
                <ItemActions className="gap-0 max-sm:flex-col">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${item.video.filename} up`}
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${item.video.filename} down`}
                    disabled={index === items.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDown />
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>

          <AddPart have={new Set(items.map((i) => i.video.path))} onAdd={(video) => setItems((list) => [...list, { video, include: true }])} />

          {plan.data && plan.data.notes.length > 0 && (
            <ul aria-label="What the merge will do" className="flex flex-col gap-1.5 text-sm">
              {plan.data.notes.map((note, i) => (
                <Note key={i} note={note} />
              ))}
            </ul>
          )}

          {gaps.length > 0 && (
            <Field orientation="horizontal">
              <Checkbox id="merge-gap-ok" checked={gapOk} onCheckedChange={setGapOk} />
              <FieldLabel htmlFor="merge-gap-ok" className="font-normal">
                Merge anyway: Part {gaps.join(', ')} is missing
              </FieldLabel>
            </Field>
          )}
        </section>

        <section aria-label="Name" className="flex min-w-0 flex-col gap-4">
          <NamePreview draft={draft} empty="Name the joined video" ext={plan.data?.ext} />
          <NameFields idPrefix="merge" values={values} onEdit={edit} draft={draft} basis={basis} />
        </section>
      </div>

      <DialogFooter className="-mx-6 -mb-6 shrink-0 rounded-b-[inherit] border-t bg-muted/50 px-6 py-4">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <ConfirmDialog
          trigger={<Button type="button" disabled={!ready}>{`Merge ${ids.length} videos…`}</Button>}
          title="Queue this merge?"
          description="The join runs between encodes. Once its length checks out the parts move to the Trash; if it doesn't, the join waits on the Downloads page for you to discard."
          confirmLabel="Queue merge"
          onConfirm={queue}
        >
          <p className="text-sm break-words">
            {ids.length} videos → <code className="bg-muted rounded px-1.5 py-0.5 break-all">{`${draft?.stem ?? ''}${plan.data?.ext ?? ''}`}</code>
          </p>
        </ConfirmDialog>
      </DialogFooter>
    </>
  )
}

const NOTE_ICON = { ok: CircleCheck, info: Info, warn: TriangleAlert, block: OctagonX } as const

function Note({ note }: { note: MergeNote }) {
  const Icon = NOTE_ICON[note.level]
  return (
    <li className={cn('flex gap-2', note.level === 'block' ? 'text-destructive' : note.level === 'warn' ? 'font-medium' : 'text-muted-foreground')}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <span className="sr-only">{note.level}: </span>
        {note.text}
      </span>
    </li>
  )
}

/** Search the library for one more video to join. */
function AddPart({ have, onAdd }: { have: Set<string>; onAdd: (video: Video) => void }) {
  const [text, setText] = useState('')
  const q = useDebouncedValue(text.trim(), 200)
  const { data } = useQuery({
    queryKey: ['library', 'add-to-merge', q],
    queryFn: () => endpoints.library({ q, view: 'all' }),
    enabled: q !== '',
  })
  const found = (q ? (data?.videos ?? []) : []).filter((v) => !have.has(v.path) && v.id != null).slice(0, 8)

  return (
    <Field>
      <FieldLabel htmlFor="merge-add">Add another video</FieldLabel>
      <Input id="merge-add" type="search" placeholder="Search names" value={text} onChange={(e) => setText(e.target.value)} />
      {q !== '' && data !== undefined && found.length === 0 && (
        <p className="text-muted-foreground text-sm">No other video matches “{q}”.</p>
      )}
      {found.length > 0 && (
        <ItemGroup aria-label="Matching videos" className="gap-1">
          {found.map((v) => (
            <Item key={v.path} role="listitem" size="xs" variant="muted">
              <ItemContent className="min-w-0">
                <ItemTitle className="line-clamp-2 font-normal break-words">{v.filename}</ItemTitle>
              </ItemContent>
              <ItemActions>
                <Button type="button" variant="outline" size="sm" aria-label={`Add ${v.filename}`} onClick={() => { onAdd(v); setText('') }}>
                  <Plus data-icon="inline-start" />
                  Add
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
    </Field>
  )
}
