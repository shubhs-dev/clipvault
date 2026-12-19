import { useQueryClient } from '@tanstack/react-query'
import { History, X } from 'lucide-react'
import { Children, type ReactNode } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import type { Draft, NamedPart } from '@/api/models'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { useRecentNames } from './recent'
import { SuggestInput } from './suggest-input'

export interface NameValues {
  people: string
  title: string
  collection: string
}
export type NameField = keyof NameValues

// The fill-in the field holds wears the primary colour, as the form's other choices do: the
// toggle's own pressed shade is too close to its neighbours' to read at a glance.
const PRESSED_FILL =
  'rounded-full aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground'

// The user's own fill-ins for a field they can't name yet, beside what the title gives away.
const FILL_INS: Record<NameField, string[]> = {
  people: ['Unknown'],
  title: ['Unknown'],
  collection: ['Unknown', 'Clips'],
}

interface NameFieldsProps {
  idPrefix: string
  values: NameValues
  /** A typed edit, or a chip/pill choice (which can change two fields at once): `how` says
   * which, so a pick can be asked about at once and typing once it stops. */
  onEdit: (patch: Partial<NameValues>, how?: 'typed' | 'picked') => void
  /** The server's answer for these fields (or the page title they came from). */
  draft: Draft | undefined
  /** The title the answer's `found` was worked out on: its pills apply only while the Title
   * field still says that (until the fresh answer they stay in place, disabled, so a click
   * doesn't make the rows jump). */
  basis: string | undefined
  /** Tighter spacing, for a form with room for little else (the add page's side column). */
  compact?: boolean
  /** What a blank People / Collection becomes (the add form's fill-ins), shown as the
   * fields' placeholders. */
  blankAs?: { people: string; title: string; collection: string }
  /** Offer an × on each person the library doesn't know: it takes them out and has the
   * server skip them from now on (the add form). */
  onIgnorePerson?: (name: string) => void
}

/**
 * People / Title / Collection, as every naming form shows them: People and Collection
 * complete from the library; under each, the server's verdict on the names (known, "did you
 * mean", new) and pills for known names the title gives away plus the fill-ins. Holds no
 * naming rules: everything shown comes from the server's answer.
 */
export function NameFields({
  idPrefix,
  values,
  onEdit,
  draft,
  basis,
  compact = false,
  blankAs,
  onIgnorePerson,
}: NameFieldsProps) {
  const fresh = draft !== undefined && basis === values.title
  const queryClient = useQueryClient()
  // A "did you mean" taken is remembered by the server, so the same text is spelt the
  // library's way from then on (here, and in every naming answer).
  const accept = (kind: 'people' | 'collection', text: string, spelling: string) => {
    endpoints.acceptSpelling({ kind, text, spelling }).then(
      () => queryClient.invalidateQueries({ queryKey: ['name'] }),
      () => toast.error(`Couldn't remember ${spelling} for ${text}; it's used this time only.`),
    )
  }
  const found = draft?.found ?? []
  const stale = !fresh

  // A fill-in is for a field still to be named: beside one that holds a name it's noise, so it
  // shows only while the field is empty or holds a fill-in (which then shows pressed).
  const showsFillIns = (field: NameField) => {
    const now = values[field].trim().toLowerCase()
    return now === '' || FILL_INS[field].some((fill) => fill.toLowerCase() === now)
  }
  // One toggle group per field: pressed shows the fill-in the field holds; pressing another
  // sets the field, and un-pressing the pressed one does nothing (the field keeps it).
  const fillIns = (field: NameField) => {
    if (!showsFillIns(field)) return null
    const chosen = FILL_INS[field].find((fill) => fill.toLowerCase() === values[field].trim().toLowerCase())
    return (
      <ToggleGroup
        key={`fill-${field}`}
        variant="outline"
        size="sm"
        spacing={1.5}
        aria-label="Fill in"
        value={chosen ? [chosen] : []}
        onValueChange={(next: string[]) => {
          const fill = next.find((f) => f !== chosen)
          if (fill) onEdit({ [field]: fill })
        }}
      >
        {FILL_INS[field].map((fill) => (
          <ToggleGroupItem key={fill} value={fill} className={PRESSED_FILL}>
            {fill}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    )
  }

  const personPills = found
    .filter((f) => f.kind === 'people')
    .map((f) => (
      <Pill
        key={`found-${f.name}`}
        kind="found"
        role="people"
        disabled={stale}
        onClick={() => {
          const now = values.people.trim()
          onEdit({
            people: now && now !== 'Unknown' ? `${now}, ${f.name}` : f.name,
            title: f.title_without,
          })
        }}
      >
        <span aria-hidden>+ </span>
        {f.name}
      </Pill>
    ))
  const collectionPills = found
    .filter((f) => f.kind === 'collection')
    .map((f) => (
      <Pill
        key={`found-${f.name}`}
        kind="found"
        role="collection"
        disabled={stale}
        onClick={() => onEdit({ collection: f.name, title: f.title_without })}
      >
        <span aria-hidden>+ </span>
        {f.name}
      </Pill>
    ))

  // What a click takes out of the Title: a name skipped before, one already in People or
  // Collection, a date (never taken out unasked: it can be what tells parts apart).
  const takeOutPills = found
    .filter((f) => f.kind === 'skip' || f.kind === 'repeat' || f.kind === 'date')
    .map((f) => (
      <Pill
        key={`${f.kind}-${f.name}`}
        kind="skip"
        label={`Take out ${f.name}`}
        disabled={stale}
        onClick={() => onEdit({ title: f.title_without })}
      >
        <span aria-hidden>− </span>
        {f.name}
      </Pill>
    ))

  const people = draft?.people ?? []

  // The names this browser saved lately, unless the title's pills, a fill-in shown or the field
  // already has them.
  const recent = useRecentNames()
  const taken = (field: NameField, kind: 'people' | 'collection', name: string) => {
    const key = name.toLowerCase()
    const inField =
      field === 'people'
        ? values.people.split(',').some((p) => p.trim().toLowerCase() === key)
        : values.collection.trim().toLowerCase() === key
    return (
      inField ||
      (showsFillIns(field) && FILL_INS[field].some((f) => f.toLowerCase() === key)) ||
      found.some((f) => f.kind === kind && f.name.toLowerCase() === key)
    )
  }
  const recentPeople = recent.people
    .filter((name) => !taken('people', 'people', name))
    .map((name) => (
      <Pill
        key={`recent-${name}`}
        kind="recent"
        onClick={() => {
          const now = values.people.trim()
          onEdit({ people: now && now !== 'Unknown' ? `${now}, ${name}` : name })
        }}
      >
        <History data-icon="inline-start" aria-hidden />
        {name}
      </Pill>
    ))
  const recentCollections = recent.collections
    .filter((name) => !taken('collection', 'collection', name))
    .map((name) => (
      <Pill key={`recent-${name}`} kind="recent" onClick={() => onEdit({ collection: name })}>
        <History data-icon="inline-start" aria-hidden />
        {name}
      </Pill>
    ))

  return (
    <div className={cn('flex flex-col', compact ? 'gap-3' : 'gap-4')}>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-people`} className="items-center">
          <RoleDot role="people" />
          People
        </FieldLabel>
        <SuggestInput
          id={`${idPrefix}-people`}
          kind="people"
          placeholder={blankAs?.people ?? 'Alice, Bob'}
          value={values.people}
          onChange={(people) => onEdit({ people }, 'typed')}
        />
        {people.length > 0 && (
          <Chips>
            {people.map((part, i) => (
              <PartChip
                role="people"
                key={`${i}-${part.text}`}
                part={part}
                onAccept={(spelling) => {
                  accept('people', part.text, spelling)
                  onEdit({
                    people: people.map((p) => (p === part ? spelling : p.text)).join(', '),
                  })
                }}
                onIgnore={onIgnorePerson && part.match !== 'exact' ? () => onIgnorePerson(part.text) : undefined}
              />
            ))}
          </Chips>
        )}
        <Pills label="People in the title">
          {personPills}
          {recentPeople}
          {fillIns('people')}
        </Pills>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-title`} className="items-center">
          <RoleDot role="title" />
          Title
        </FieldLabel>
        <Input
          id={`${idPrefix}-title`}
          value={values.title}
          placeholder={blankAs?.title}
          onChange={(e) => onEdit({ title: e.target.value }, 'typed')}
        />
        <Pills label="Title suggestions">
          {takeOutPills}
          {fillIns('title')}
        </Pills>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-collection`} className="items-center">
          <RoleDot role="collection" />
          Collection
        </FieldLabel>
        <SuggestInput
          id={`${idPrefix}-collection`}
          kind="collections"
          placeholder={blankAs?.collection}
          value={values.collection}
          onChange={(collection) => onEdit({ collection }, 'typed')}
        />
        {draft?.collection && (
          <Chips>
            <PartChip
              role="collection"
              part={draft.collection}
              onAccept={(collection) => {
                accept('collection', draft.collection!.text, collection)
                onEdit({ collection })
              }}
            />
          </Chips>
        )}
        <Pills label="Collections in the title">
          {collectionPills}
          {recentCollections}
          {fillIns('collection')}
        </Pills>
      </Field>
    </div>
  )
}

// The segment chips' colours (segment-roles.tsx), so each field reads as the one its part of
// the title fills.
const DOT = {
  people: 'bg-role-people',
  title: 'bg-muted-foreground',
  collection: 'bg-role-collection',
} as const

function RoleDot({ role }: { role: keyof typeof DOT }) {
  return <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[role])} />
}

// Whole class names, so Tailwind sees them.
const CHIP = {
  people: 'bg-role-people-muted',
  collection: 'bg-role-collection-muted',
}
const FOUND = {
  people: 'border-role-people bg-role-people-muted text-role-people hover:bg-role-people-muted/70',
  collection: 'border-role-collection bg-role-collection-muted text-role-collection hover:bg-role-collection-muted/70',
}

function Chips({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-1.5">{children}</div>
}

/** One name as the server matched it against the library. */
function PartChip({
  part,
  role,
  onAccept,
  onIgnore,
}: {
  part: NamedPart
  role: 'people' | 'collection'
  onAccept: (spelling: string) => void
  /** Take this name out and skip it from now on. */
  onIgnore?: () => void
}) {
  return (
    <span
      data-role={role}
      className={cn('inline-flex min-h-6 items-center gap-1.5 rounded-md px-2 py-0.5 text-xs', CHIP[role])}
    >
      <span>{part.text}</span>
      {part.match === 'new' && <Badge variant="outline">new</Badge>}
      {part.match === 'loose' && part.suggestion && (
        <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={() => onAccept(part.suggestion)}>
          did you mean {part.suggestion}?
        </Button>
      )}
      {onIgnore && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="-mr-1 size-4"
          aria-label={`Ignore ${part.text}`}
          title="Take out, and skip from now on"
          onClick={onIgnore}
        >
          <X />
        </Button>
      )}
    </span>
  )
}

function Pills({ children, label }: { children: ReactNode; label: string }) {
  // Nothing to offer: no empty row taking up a gap under the field.
  if (Children.toArray(children).length === 0) return null
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {children}
    </div>
  )
}

function Pill({
  children,
  onClick,
  kind,
  role,
  disabled = false,
  label,
}: {
  children: ReactNode
  onClick: () => void
  /** found: a name in the title; skip: a skipped name in the title; recent: one saved lately. */
  kind: 'found' | 'skip' | 'recent'
  /** For a found name: the role whose colour it wears. */
  role?: 'people' | 'collection'
  disabled?: boolean
  /** The accessible name, when the text alone doesn't say what a click does. */
  label?: string
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={cn(
        'rounded-full',
        kind === 'found' && role && FOUND[role],
        kind === 'skip' && 'border-dashed text-muted-foreground',
      )}
      disabled={disabled}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
