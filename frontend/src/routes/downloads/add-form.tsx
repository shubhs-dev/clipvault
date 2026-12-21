import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronDown, History } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { DownloadRow, Seen } from '@/api/models'
import { Hint } from '@/components/hint'
import { NamePreview, NameWarnings } from '@/components/naming/name-preview'
import { NamingSection } from '@/components/naming/naming-section'
import { rememberNames } from '@/components/naming/recent'
import { SegmentRoles } from '@/components/naming/segment-roles'
import { useNaming } from '@/components/naming/use-naming'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { shortDate } from '@/lib/format'
import { isSubmitShortcut, MOD_KEY } from '@/lib/shortcut'
import type { Sent } from '@/lib/sent'
import { PRIMARY_ACTION } from '@/lib/dialog-shortcuts'

const schema = z.object({
  url: z.union([z.literal(''), z.url('Paste a whole link, starting https://')]),
  pageTitle: z.string(),
})
type AddValues = z.infer<typeof schema>

// What the server makes of a blank field for a new download (`fill_download`, once anything
// is named), as placeholders.
const BLANK_AS = { people: 'Unknown', title: 'Unknown', collection: 'Clips' }

interface AddFormProps {
  /** A bulk-pasted download waiting for its name, or null for a new link. */
  naming: DownloadRow | null
  /** A cancelled or failed download being re-added with changes: the form starts from its
   * link and page title, and the old entry is removed once the new download is queued. */
  reAdd?: DownloadRow | null
  /** A link sent from the browser extension, to start the form with (when not naming). */
  sent?: Sent | null
  /** The user changed something in the form. */
  onEdit?: () => void
  /** Saved, cleared or stopped: the page remounts the form empty. */
  onDone: () => void
  /** Opens the Downloads page: the "View in Downloads" action on the queued toast. */
  onViewDownloads?: () => void
  /** Put the cursor in Link: the form starts again after an add, ready for the next link. */
  autoFocus?: boolean
}

/**
 * Paste a link and its page title; the server splits the title into segments, guesses each
 * one's role and answers with the name. Clicking a role asks again with the roles given;
 * editing People / Title / Collection takes over from the segments, which then dim until
 * "Use the split again". A sent link may carry people, title or collection read off the page
 * on their own: they guide the split and win for their fields until the page title or a role
 * changes. Once anything is named, a blank field is saved as Unknown (Collection: Clips). The
 * naming itself is `useNaming`, as in every form that names a video; this form holds no
 * naming logic.
 */
export function AddForm({
  naming,
  reAdd = null,
  sent = null,
  onEdit,
  onDone,
  onViewDownloads,
  autoFocus = false,
}: AddFormProps) {
  const { control, handleSubmit, getValues } = useForm<AddValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      url: naming?.url ?? reAdd?.url ?? sent?.url ?? '',
      pageTitle: naming?.page_title ?? (reAdd ? reAdd.page_title || reAdd.name || '' : (sent?.title ?? '')),
    },
  })
  // Submitting a duplicate asks first.
  const [confirming, setConfirming] = useState(false)
  // Whether the add (once confirmed) goes to the top of the waiting line: the split button's
  // menu item, Shift+click, or Shift+⌘/Ctrl+Enter.
  const [toTop, setToTop] = useState(false)

  const [url, pageTitle] = useWatch({ control, name: ['url', 'pageTitle'] })
  const name = useNaming({
    fill: 'download',
    split: { pageTitle, named: naming || reAdd ? null : sent?.named },
    onEdit,
  })
  const { draft } = name

  const seenUrl = useDebouncedValue(url.trim(), 250)
  const { data: seen = [] } = useQuery({
    queryKey: keys.seen(seenUrl),
    queryFn: () => endpoints.downloads.seen(seenUrl),
    enabled: seenUrl !== '' && naming === null,
  })

  const save = useMutation({
    mutationFn: (top: boolean): Promise<unknown> => {
      const values = getValues()
      const body = {
        name: draft?.stem ?? '',
        page_title: values.pageTitle,
        // The roles go along so the server can remember what was skipped.
        roles: name.roles,
      }
      return naming
        ? endpoints.downloads.name(naming.id, body)
        : endpoints.downloads.add({ url: values.url, ...body, to_top: top })
    },
    onSuccess: async (_, top) => {
      toast.success(
        `Queued ${draft?.stem || 'the video'}${top ? ' at the top' : ''}`,
        onViewDownloads ? { action: { label: 'View in Downloads', onClick: onViewDownloads } } : undefined,
      )
      if (draft?.stem) rememberNames(draft)
      if (reAdd && !naming) {
        // The new download is queued either way; only the old entry may be left behind.
        try {
          await endpoints.downloads.remove(reAdd.id)
        } catch {
          toast.error("Couldn't remove the old entry; remove it from the queue yourself.")
        }
      }
      onDone()
    },
  })

  const hasUrl = url.trim() !== '' || naming !== null
  // Only the answer for the name as it shows now may be saved.
  const complete = Boolean(draft?.complete) && name.settled
  const ready = hasUrl && complete
  // "Download anyway" sends an incomplete name on purpose; Enter in a field only sends a
  // complete one, as the Add button does.
  const seenNow = seenUrl === url.trim() ? seen : []
  const sameAs = draft?.same_as ?? []
  const duplicate = sameAs.length > 0 || seenNow.length > 0
  // Adding to the top is for a new link: a bulk-pasted one being named keeps its place.
  const canTop = naming === null
  const submit = (anyway: boolean, top = false) =>
    handleSubmit(() => {
      if (!((ready || anyway) && hasUrl)) return
      const atTop = top && canTop
      setToTop(atTop)
      if (duplicate) setConfirming(true)
      else save.mutate(atTop)
    })

  // Ctrl/⌘+Enter works anywhere on the page, not only inside the form, and Esc clears it (as
  // Clear does). The listener is re-attached with each render's submit; it stays quiet while a
  // dialog is open, and Esc while a suggestion list is (Esc closes that first).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return
      if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (document.querySelector('[role="listbox"]')) return
        e.preventDefault()
        onDone()
        return
      }
      if (!isSubmitShortcut(e)) return
      e.preventDefault()
      void submit(false, e.shiftKey)()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  })

  // Nothing to name yet: no title to work from, and no name typed.
  const nothingYet = !name.hasSplit && name.following

  return (
    // overflow-visible: the action bar sticks to the bottom of the scroller, which a clipping
    // card would stop.
    <Card className="overflow-visible pb-0">
      {(naming || reAdd) && (
        // Adding a new link needs no heading (the page says Add); naming or re-adding one does.
        <CardHeader>
          <CardTitle>{naming ? 'Name a download' : 'Re-add a download'}</CardTitle>
          {reAdd && !naming && (
            <CardDescription>Change the link or name and queue it again. The old entry is replaced.</CardDescription>
          )}
        </CardHeader>
      )}
      <CardContent>
        {/* Two columns from lg, so the whole form fits on one screen: what was pasted on the
            left, the name it makes on the right. */}
        <form
          id="add-form"
          onSubmit={submit(false)}
          autoComplete="off"
          className="grid gap-6 lg:grid-cols-[1fr_auto_1fr] lg:gap-x-8"
          aria-label="Add a download"
        >
          <div className="flex flex-col gap-3">
            <Controller
              name="url"
              control={control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="add-url">Link</FieldLabel>
                  <Input
                    {...field}
                    onChange={(e) => {
                      field.onChange(e)
                      onEdit?.()
                    }}
                    id="add-url"
                    autoFocus={autoFocus}
                    type="url"
                    inputMode="url"
                    placeholder="https://…"
                    spellCheck={false}
                    disabled={naming !== null}
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.error && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
            {seenNow.length > 0 && <SeenNote seen={seenNow} />}

            <Controller
              name="pageTitle"
              control={control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="add-page-title">Page title</FieldLabel>
                  <Input
                    {...field}
                    id="add-page-title"
                    placeholder="Paste the page's title"
                    onChange={(e) => {
                      field.onChange(e)
                      // A new title gets a fresh guess, and the segments drive the fields again.
                      name.newTitle()
                      onEdit?.()
                    }}
                  />
                </Field>
              )}
            />

            {name.segments.length > 0 && (
              <SegmentRoles
                segments={name.segments}
                onRole={name.pickRole}
                onFollow={name.following ? undefined : name.useSplit}
              />
            )}
          </div>

          <Separator orientation="vertical" className="hidden lg:block" />

          <div className="flex flex-col gap-3">
            {nothingYet ? (
              <section
                aria-label="Naming"
                className="text-muted-foreground flex flex-col justify-center gap-1 rounded-lg border border-dashed p-5 text-sm lg:min-h-full"
              >
                <h3 className="text-foreground font-medium">Naming</h3>
                <p>
                  Paste the page's title and clipvault works out the name: who's in it, the title and the collection.
                  Without one, the video keeps its own title.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2 self-start"
                  onClick={name.nameYourself}
                >
                  Name it yourself
                </Button>
              </section>
            ) : (
              <NamingSection naming={name} idPrefix="add" blankAs={BLANK_AS} compact preview={false} />
            )}
          </div>
        </form>
        {/* The name itself is in the action bar, always in view; what it would duplicate, here. */}
        <NameWarnings draft={draft} tidied className="mt-6" />
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Add a duplicate?</AlertDialogTitle>
              <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
                {seenNow.length > 0 && (
                  <p>
                    You already downloaded this link
                    {seenNow.length > 1 ? ` ${seenNow.length} times` : ''}, last on{' '}
                    {shortDate(seenNow[0]!.added_at) || 'an earlier date'} as{' '}
                    <code>{seenNow[0]!.name || "the video's own title"}</code>.
                  </p>
                )}
                {sameAs.length > 0 && (
                  <p>
                    This name, or the name tidied (no dates, skipped text or people in the title), is already in the
                    library as {sameAs.join(', ')}. clipvault treats them as the same video and keeps only the better
                    copy.
                  </p>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                {...PRIMARY_ACTION}
                onClick={() => {
                  setConfirming(false)
                  save.mutate(toTop)
                }}
              >
                Add anyway
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
      {/* Pinned to the bottom of the screen while the form runs past it (above the phone's
          bottom nav, BottomNav in app-shell.tsx: 3.5rem), like a dialog's footer. */}
      <CardFooter className="bg-muted sticky bottom-0 z-10 flex-wrap justify-between gap-x-4 gap-y-2 border-t py-3 [.border-t]:pt-3 max-md:bottom-[calc(3.5rem+env(safe-area-inset-bottom))]">
        <NamePreview draft={draft} empty="Named after the video's own title" size="bar" className="basis-full" />
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" onClick={onDone} aria-keyshortcuts="Escape">
            {naming ? 'Stop naming' : 'Clear'}
          </Button>
          <Kbd className="hidden md:inline-flex" aria-hidden>
            Esc
          </Kbd>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {hasUrl && !complete && (
            <Button type="button" variant="ghost" disabled={save.isPending} onClick={submit(true)}>
              Download anyway
            </Button>
          )}
          <KbdGroup className="hidden md:inline-flex" aria-hidden>
            <Kbd>{MOD_KEY}</Kbd>
            <Kbd>Enter</Kbd>
          </KbdGroup>
          {canTop ? (
            <ButtonGroup>
              <Hint label={`Shift+click or Shift+${MOD_KEY}+Enter: add to the top of the queue`}>
                <Button
                  type="submit"
                  form="add-form"
                  aria-keyshortcuts="Control+Enter Meta+Enter Shift+Control+Enter Shift+Meta+Enter"
                  disabled={!ready || save.isPending}
                  onClick={(e) => {
                    if (!e.shiftKey) return
                    e.preventDefault()
                    void submit(false, true)()
                  }}
                >
                  Add to queue
                </Button>
              </Hint>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button size="icon" aria-label="More ways to add" disabled={!ready || save.isPending} />}
                >
                  <ChevronDown />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="end" className="w-48">
                  <DropdownMenuItem onClick={() => void submit(false, true)()}>Add to top of queue</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ButtonGroup>
          ) : (
            <Button
              type="submit"
              form="add-form"
              aria-keyshortcuts="Control+Enter Meta+Enter"
              disabled={!ready || save.isPending}
            >
              Save and queue
            </Button>
          )}
        </div>
      </CardFooter>
    </Card>
  )
}

/** "You've downloaded this link before": a warning, not a block. Re-downloading for a better
 * copy is a fair thing to do. */
function SeenNote({ seen }: { seen: Seen[] }) {
  const last = seen[0]!
  const when = shortDate(last.added_at) || 'before'
  return (
    <Alert>
      <History />
      <AlertDescription>
        <span>
          Already downloaded on {when} as <code>{last.name || "the video's own title"}</code>
          {last.present && last.where ? (
            <>
              {' '}
              — now at <code>{last.where}</code>.
            </>
          ) : last.stage ? (
            last.stage === 'encoding' ? (
              ' — being encoded now.'
            ) : (
              ' — waiting to be encoded.'
            )
          ) : (
            " — it's no longer in the library."
          )}
          {seen.length > 1 && ` (${seen.length} times in all.)`}
        </span>
      </AlertDescription>
    </Alert>
  )
}
