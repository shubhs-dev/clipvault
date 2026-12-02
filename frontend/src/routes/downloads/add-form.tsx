import { zodResolver } from '@hookform/resolvers/zod'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { History } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { DownloadRow, NameOut, Role, Seen } from '@/api/models'
import { NameFields, type NameValues } from '@/components/naming/name-fields'
import { NamePreview } from '@/components/naming/name-preview'
import { withRole } from '@/components/naming/roles'
import { SegmentRoles } from '@/components/naming/segment-roles'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { shortDate } from '@/lib/format'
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

function fieldsOf(answer: NameOut): NameValues {
  return {
    people: answer.people.map((p) => p.text).join(', '),
    title: answer.title,
    collection: answer.collection?.text ?? '',
  }
}

interface AddFormProps {
  /** A bulk-pasted download waiting for its name, or null for a new link. */
  naming: DownloadRow | null
  /** A link sent from the browser extension, to start the form with (when not naming). */
  sent?: Sent | null
  /** The user changed something in the form. */
  onEdit?: () => void
  /** Saved, cleared or stopped: the page remounts the form empty. */
  onDone: () => void
}

/**
 * Paste a link and its page title; the server splits the title into segments, guesses each
 * one's role and answers with the name (`/api/name`). Clicking a role asks again with the
 * roles given. Typing in People / Title / Collection takes over from the segments: the
 * fields are then sent as they are (`/api/name/fields`). The form holds no naming logic.
 */
export function AddForm({ naming, sent = null, onEdit, onDone }: AddFormProps) {
  const { control, handleSubmit, setValue, getValues } = useForm<AddValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      url: naming?.url ?? sent?.url ?? '',
      pageTitle: naming?.page_title ?? sent?.title ?? '',
      ...EMPTY,
    },
  })
  // "segments": the fields show the segments' answer; "fields": the user typed in them.
  const [mode, setMode] = useState<'segments' | 'fields'>('segments')
  // null until the user picks a role: the server guesses.
  const [roles, setRoles] = useState<Role[] | null>(null)

  const [url, pageTitle, people, title, collection] = useWatch({
    control,
    name: ['url', 'pageTitle', 'people', 'title', 'collection'],
  })
  const typed: NameValues = { people, title, collection }

  // Answers are keyed by what was asked, so one for a title since changed is never shown as
  // the current one.
  const askedTitle = useDebouncedValue(pageTitle, 150)
  const hasTitle = askedTitle.trim() !== ''
  const nameQuery = useQuery({
    queryKey: ['name', askedTitle, roles],
    queryFn: () => endpoints.name(askedTitle, roles),
    enabled: hasTitle,
    placeholderData: keepPreviousData,
  })
  const nameAnswer = hasTitle ? nameQuery.data : undefined
  const fromSegments = mode === 'segments' && hasTitle

  const shown: NameValues = mode === 'segments' ? (nameAnswer ? fieldsOf(nameAnswer) : EMPTY) : typed
  // Debounced as a string: a fresh object each render would never settle.
  const askedFields = JSON.parse(useDebouncedValue(JSON.stringify(shown), 150)) as NameValues
  const fieldsQuery = useQuery({
    queryKey: ['name', 'fields', askedFields],
    queryFn: async () => ({ asked: askedFields, draft: await endpoints.nameFields(askedFields) }),
    enabled: !fromSegments,
    placeholderData: keepPreviousData,
  })
  const draft = fromSegments ? nameAnswer : fieldsQuery.data?.draft
  // The title the answer's pills were worked out on.
  const basis = fromSegments ? nameAnswer?.title : fieldsQuery.data?.asked.title

  const editFields = (patch: Partial<NameValues>) => {
    const next = { ...shown, ...patch }
    setValue('people', next.people)
    setValue('title', next.title)
    setValue('collection', next.collection)
    setMode('fields')
    onEdit?.()
  }
  const pickRole = (index: number, role: Role) => {
    if (!nameAnswer) return
    setRoles(withRole(nameAnswer.segments.map((s) => s.role), index, role))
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
      return naming
        ? endpoints.downloads.name(naming.id, body)
        : endpoints.downloads.add({ url: values.url, ...body })
    },
    onSuccess: () => {
      toast.success(`Queued ${draft?.stem || 'the video'}`)
      onDone()
    },
  })

  const hasUrl = url.trim() !== '' || naming !== null
  const complete = Boolean(draft?.complete)
  const ready = hasUrl && complete
  // "Download anyway" sends an incomplete name on purpose; Enter in a field only sends a
  // complete one, as the Add button does.
  const submit = (anyway: boolean) => handleSubmit(() => (ready || anyway) && hasUrl && save.mutate())

  return (
    <Card>
      <CardHeader>
        <CardTitle>{naming ? 'Name a download' : 'Add a download'}</CardTitle>
        <CardAction>
          <Button type="button" variant="ghost" size="sm" onClick={onDone}>
            {naming ? 'Stop naming' : 'Clear'}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit(false)} autoComplete="off" className="flex flex-col gap-4" aria-label="Add a download">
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
          {seen.length > 0 && seenUrl === url.trim() && <SeenNote seen={seen} />}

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

          <NameFields idPrefix="add" values={shown} onEdit={editFields} draft={draft} basis={basis} />
          <NamePreview draft={draft} empty="Named after the video's own title" />

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={!ready || save.isPending}>
              {naming ? 'Save and queue' : 'Add to queue'}
            </Button>
            {hasUrl && !complete && (
              <Button type="button" variant="ghost" disabled={save.isPending} onClick={submit(true)}>
                Download anyway
              </Button>
            )}
          </div>
        </form>
      </CardContent>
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
