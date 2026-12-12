import { zodResolver } from '@hookform/resolvers/zod'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { History } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { DownloadRow, Role, Seen } from '@/api/models'
import { NameFields, type NameValues } from '@/components/naming/name-fields'
import { NamePreview } from '@/components/naming/name-preview'
import { rememberNames } from '@/components/naming/recent'
import { withRole } from '@/components/naming/roles'
import { SegmentRoles } from '@/components/naming/segment-roles'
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
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { shortDate } from '@/lib/format'
import { isSubmitShortcut, MOD_KEY } from '@/lib/shortcut'
import type { Sent } from '@/lib/sent'

const schema = z.object({
  url: z.union([z.literal(''), z.url('Paste a whole link, starting https://')]),
  pageTitle: z.string(),
  people: z.string(),
  title: z.string(),
  collection: z.string(),
})
type AddValues = z.infer<typeof schema>

const EMPTY: NameValues = { people: '', title: '', collection: '' }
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
 * one's role and answers with the name (`/api/name`). Clicking a role asks again with the
 * roles given. Typing in People / Title / Collection takes over from the segments: the
 * fields are then sent as they are (`/api/name/fields`). A sent link may carry people, title or
 * collection read off the page on their own: those win over the segments' answer for their
 * fields until the page title or a role changes. With a title, a blank People is saved as
 * "Unknown" and a blank Collection as "Clips" (the server fills them: `fill_download`). The
 * form holds no naming logic.
 */
export function AddForm({ naming, reAdd = null, sent = null, onEdit, onDone, onViewDownloads, autoFocus = false }: AddFormProps) {
  const { control, handleSubmit, setValue, getValues } = useForm<AddValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      url: naming?.url ?? reAdd?.url ?? sent?.url ?? '',
      pageTitle: naming?.page_title ?? (reAdd ? reAdd.page_title || reAdd.name || '' : (sent?.title ?? '')),
      ...EMPTY,
    },
  })
  // "segments": the fields show the segments' answer; "fields": the user typed in them.
  const [mode, setMode] = useState<'segments' | 'fields'>('segments')
  // null until the user picks a role: the server guesses.
  const [roles, setRoles] = useState<Role[] | null>(null)
  // Fields sent with the link, which the server lays over the segments' answer (less what was
  // skipped before); dropped once the user picks a role or changes the page title (they then
  // want what the segments give).
  const [overrides, setOverrides] = useState<Partial<NameValues>>(() => (naming || reAdd ? {} : (sent?.named ?? {})))
  const overridden = Object.keys(overrides).length > 0
  // Submitting a duplicate asks first.
  const [confirming, setConfirming] = useState(false)

  const [url, pageTitle, people, title, collection] = useWatch({
    control,
    name: ['url', 'pageTitle', 'people', 'title', 'collection'],
  })
  const typed: NameValues = { people, title, collection }

  // Answers are keyed by what was asked, so one for a title since changed is never shown as
  // the current one.
  const askedTitle = useDebouncedValue(pageTitle, 150)
  const hasTitle = askedTitle.trim() !== ''
  const named = overridden ? overrides : null
  // Something to name: a title to split, or fields sent with the link.
  const asksName = hasTitle || overridden
  const nameQuery = useQuery({
    queryKey: ['name', askedTitle, roles, named],
    // One answer per change: the fields to show and the name, blanks filled as for a download.
    queryFn: () => endpoints.name(askedTitle, roles, named, true),
    enabled: asksName,
    placeholderData: keepPreviousData,
  })
  const nameAnswer = asksName ? nameQuery.data : undefined
  const shown: NameValues = mode === 'segments' ? (nameAnswer?.fields ?? EMPTY) : typed
  const fromSegments = mode === 'segments' && asksName

  // Debounced as a string: a fresh object each render would never settle.
  const askedFields = JSON.parse(useDebouncedValue(JSON.stringify(shown), 150)) as NameValues
  const fieldsQuery = useQuery({
    queryKey: ['name', 'fields', askedFields],
    queryFn: async () => ({
      asked: askedFields,
      draft: await endpoints.nameFields({ ...askedFields, fill_download: true }),
    }),
    enabled: !fromSegments,
    placeholderData: keepPreviousData,
  })
  // The answer to show, once it is the one for what's in the fields. Until then the last one
  // shown stays: no blank preview, nor an older answer coming back, between a click and its
  // answer.
  const settled = fromSegments
    ? nameAnswer && { draft: nameAnswer, basis: nameAnswer.fields.title }
    : fieldsQuery.data && !fieldsQuery.isPlaceholderData
      ? { draft: fieldsQuery.data.draft, basis: fieldsQuery.data.asked.title }
      : undefined
  const [last, setLast] = useState(settled)
  if (settled && (settled.draft !== last?.draft || settled.basis !== last?.basis)) setLast(settled)
  const { draft, basis } = settled ?? last ?? { draft: undefined, basis: undefined }

  const editFields = (patch: Partial<NameValues>) => {
    const next = { ...shown, ...patch }
    setValue('people', next.people)
    setValue('title', next.title)
    setValue('collection', next.collection)
    setMode('fields')
    onEdit?.()
  }
  // A person's ×: out of the field now, and skipped from now on (the server's list, which
  // Settings shows). The field keeps what's left.
  const queryClient = useQueryClient()
  const ignorePerson = (name: string) => {
    const left = (draft?.people ?? []).map((p) => p.text).filter((p) => p !== name)
    editFields({ people: left.join(', ') })
    // The name comes out of the Title too, unless it was edited meanwhile.
    const asked = shown.title
    endpoints.rememberSkip(name, asked).then(
      (answer) => {
        if (answer.title !== null && getValues('title') === asked) setValue('title', answer.title)
        return queryClient.invalidateQueries({ queryKey: ['name'] })
      },
      () => toast.error(`Couldn't remember to skip ${name}; it's out of this name only.`),
    )
  }
  const pickRole = (index: number, role: Role) => {
    if (!nameAnswer) return
    setRoles(
      withRole(
        nameAnswer.segments.map((s) => s.role),
        index,
        role,
      ),
    )
    setOverrides({})
    setMode('segments')
    onEdit?.()
  }

  const seenUrl = useDebouncedValue(url.trim(), 250)
  const { data: seen = [] } = useQuery({
    queryKey: keys.seen(seenUrl),
    queryFn: () => endpoints.downloads.seen(seenUrl),
    enabled: seenUrl !== '' && naming === null,
  })

  const save = useMutation({
    mutationFn: (): Promise<unknown> => {
      const values = getValues()
      const body = {
        name: draft?.stem ?? '',
        page_title: values.pageTitle,
        // The roles go along so the server can remember what was skipped.
        roles: nameAnswer ? nameAnswer.segments.map((s) => s.role) : null,
      }
      return naming ? endpoints.downloads.name(naming.id, body) : endpoints.downloads.add({ url: values.url, ...body })
    },
    onSuccess: async () => {
      toast.success(
        `Queued ${draft?.stem || 'the video'}`,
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
  const complete = Boolean(draft?.complete)
  const ready = hasUrl && complete
  // "Download anyway" sends an incomplete name on purpose; Enter in a field only sends a
  // complete one, as the Add button does.
  const seenNow = seenUrl === url.trim() ? seen : []
  const sameAs = draft?.same_as ?? []
  const duplicate = sameAs.length > 0 || seenNow.length > 0
  const submit = (anyway: boolean) =>
    handleSubmit(() => {
      if (!((ready || anyway) && hasUrl)) return
      if (duplicate) setConfirming(true)
      else save.mutate()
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
      void submit(false)()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  })

  // Nothing to name yet: no title to work from, and no name typed.
  const nothingYet = !hasTitle && mode === 'segments' && !overridden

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
                      setRoles(null)
                      setOverrides({})
                      setMode('segments')
                      onEdit?.()
                    }}
                  />
                </Field>
              )}
            />

            {nameAnswer && nameAnswer.segments.length > 0 && (
              <SegmentRoles segments={nameAnswer.segments} onRole={pickRole} />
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
                <Button type="button" variant="outline" size="sm" className="mt-2 self-start" onClick={() => setMode('fields')}>
                  Name it yourself
                </Button>
              </section>
            ) : (
              <NameFields
                idPrefix="add"
                values={shown}
                onEdit={editFields}
                draft={draft}
                basis={basis}
                blankAs={BLANK_AS}
                onIgnorePerson={ignorePerson}
                compact
              />
            )}
          </div>
        </form>
        {/* The result, full width and large, just above the action bar. */}
        <NamePreview draft={draft} empty="Named after the video's own title" size="large" className="mt-6" />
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
                    This name is already in the library as {sameAs.join(', ')}. clipvault treats them as the same video
                    and keeps only the better copy.
                  </p>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setConfirming(false)
                  save.mutate()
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
      <CardFooter className="bg-muted sticky bottom-0 z-10 justify-between gap-2 border-t py-3 [.border-t]:pt-3 max-md:bottom-[calc(3.5rem+env(safe-area-inset-bottom))]">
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
          <Button type="submit" form="add-form" aria-keyshortcuts="Control+Enter Meta+Enter" disabled={!ready || save.isPending}>
            {naming ? 'Save and queue' : 'Add to queue'}
          </Button>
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
          ) : (
            " — it's no longer where it was put, so it may have been removed."
          )}
          {seen.length > 1 && ` (${seen.length} times in all.)`}
        </span>
      </AlertDescription>
    </Alert>
  )
}
