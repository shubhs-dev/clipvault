import { ArrowDown, ArrowUp, Search, SlidersHorizontal, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PRIMARY_ACTION } from '@/lib/dialog-shortcuts'
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useIsPhone } from '@/hooks/use-phone'
import { cn } from '@/lib/utils'
import type { Facet } from './facets'
import {
  RESOLUTIONS,
  SORTS,
  SORT_LABEL,
  SUBTITLES,
  SUBTITLES_LABEL,
  activeFilters,
  peopleOf,
  takesFilters,
  takesSearch,
  type FilterPatch,
  type LibrarySearch,
  type Sort,
} from './search'

const ANY = 'any' as const
const SORT_ITEMS = SORTS.map((value) => ({ value, label: SORT_LABEL[value] }))
const RESOLUTION_ITEMS: { value: string; label: string }[] = [
  { value: ANY, label: 'Any resolution' },
  ...RESOLUTIONS.map((r) => ({ value: r, label: r })),
]
const SUBTITLES_ITEMS = [
  { value: ANY, label: 'With or without' },
  ...SUBTITLES.map((value) => ({ value, label: SUBTITLES_LABEL[value] })),
]

interface FilterBarProps {
  search: LibrarySearch
  onChange: (patch: FilterPatch, options?: { replace?: boolean }) => void
  people: Facet[]
  collections: Facet[]
  /** The direction the server sorted in (its answer, not what the URL asked). */
  desc: boolean | undefined
}

/**
 * The Library's filters, all reading and writing the URL's search params (the views are the
 * page's tabs): a search box, and (in a bottom drawer behind a "Filters" button on a phone,
 * always shown from `md`) people, collection, resolution, subtitles and sort. People and collection are
 * picked from the library's own lists, so the server matches exactly what was picked; or
 * searched for as typed ("Any containing …"), matching every name that contains it. Several
 * people list the videos with all of them.
 */
export function FilterBar({ search, onChange, people, collections, desc }: FilterBarProps) {
  const [open, setOpen] = useState(false)
  const phone = useIsPhone()
  const active = activeFilters(search)
  const filtering = takesFilters(search.view)

  return (
    <div className="flex flex-col gap-3">
      {takesSearch(search.view) && (
        <div className="flex gap-2">
          <SearchBox q={search.q} onSearch={(q) => onChange({ q }, { replace: true })} />
          {filtering && (
            <Button
              type="button"
              variant="outline"
              className="md:hidden"
              aria-haspopup="dialog"
              onClick={() => setOpen(true)}
            >
              <SlidersHorizontal data-icon="inline-start" />
              Filters{active > 0 && ` (${active})`}
            </Button>
          )}
        </div>
      )}

      {search.tag && filtering && (
        <div className="flex items-center gap-2 text-sm">
          <Badge variant="secondary">Tagged {search.tag}</Badge>
          <Button type="button" variant="ghost" size="xs" onClick={() => onChange({ tag: undefined })}>
            <X /> Clear tag
          </Button>
        </div>
      )}

      {filtering && (
        <PhoneDrawer
          phone={phone}
          open={open}
          onOpenChange={setOpen}
          onClear={
            active > 0
              ? () =>
                  onChange({
                    person: undefined,
                    person_has: undefined,
                    collection: undefined,
                    collection_has: undefined,
                    resolution: undefined,
                    subtitles: undefined,
                    tag: undefined,
                    sort: undefined,
                    order: undefined,
                  })
              : undefined
          }
        >
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <PeopleFilter
              facets={people}
              picked={peopleOf(search)}
              has={search.person_has}
              onPick={(names, has) => onChange({ person: names.join(',') || undefined, person_has: has })}
            />
            <PickFilter
              label="Collection"
              allLabel="All collections"
              facets={collections}
              value={search.collection}
              has={search.collection_has}
              onPick={(collection, has) => onChange({ collection, collection_has: has })}
            />
            <ChoiceFilter
              id="library-resolution"
              label="Resolution"
              items={RESOLUTION_ITEMS}
              value={search.resolution}
              onPick={(resolution) => onChange({ resolution })}
            />
            <ChoiceFilter
              id="library-subtitles"
              label="Subtitles"
              items={SUBTITLES_ITEMS}
              value={search.subtitles}
              onPick={(subtitles) => onChange({ subtitles })}
            />
            <Field>
              <FieldLabel htmlFor="library-sort">Sort</FieldLabel>
              <div className="flex gap-2">
                <Select
                  items={SORT_ITEMS}
                  value={search.sort ?? 'name'}
                  // A new order starts in its own natural direction, so `order` is dropped.
                  onValueChange={(sort) =>
                    onChange({ sort: (sort ?? undefined) as Sort | undefined, order: undefined })
                  }
                >
                  <SelectTrigger id="library-sort" className="min-w-0 flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SORT_ITEMS.map((s) => (
                      <SelectItem key={s.value} value={s.value}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={desc ? 'Descending, switch to ascending' : 'Ascending, switch to descending'}
                  disabled={desc === undefined}
                  onClick={() => onChange({ order: desc ? 'asc' : 'desc' })}
                >
                  {desc ? <ArrowDown /> : <ArrowUp />}
                </Button>
              </div>
            </Field>
          </div>
        </PhoneDrawer>
      )}
    </div>
  )
}

/** One of a few fixed values, or any. Like the person and collection boxes: an x takes the
 * chevron's place once one is picked. */
function ChoiceFilter<T extends string>({
  id,
  label,
  items,
  value,
  onPick,
}: {
  id: string
  label: string
  /** The choices, "any" (`ANY`) first. */
  items: { value: T | typeof ANY; label: string }[]
  value: T | undefined
  onPick: (value: T | undefined) => void
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <Select
          items={items}
          value={(value ?? ANY) as string}
          onValueChange={(v) => onPick(v === ANY || v === null ? undefined : (v as T))}
        >
          <SelectTrigger id={id} className={cn('w-full', value && '[&>svg:last-child]:invisible')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {value && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Clear ${label.toLowerCase()}`}
            className="absolute top-1/2 right-2 -translate-y-1/2"
            onClick={() => onPick(undefined)}
          >
            {/* The size of the person and collection boxes' x. */}
            <X className="size-4" />
          </Button>
        )}
      </div>
    </Field>
  )
}

/** On a phone the filters sit in a bottom drawer, which the list updates behind; from `md`
 * they're shown in place. */
function PhoneDrawer({
  phone,
  open,
  onOpenChange,
  onClear,
  children,
}: {
  phone: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Clears every filter; absent while none is set. */
  onClear?: () => void
  children: ReactNode
}) {
  if (!phone) return children
  return (
    <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Filters</DrawerTitle>
          <DrawerDescription>The library updates as you pick.</DrawerDescription>
        </DrawerHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        <DrawerFooter className="rounded-b-[inherit] border-t bg-muted/50 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <DrawerClose render={<Button type="button" {...PRIMARY_ACTION} />}>Done</DrawerClose>
          {onClear && (
            <Button type="button" variant="outline" onClick={onClear}>
              Clear filters
            </Button>
          )}
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}

/** The search box. What's typed is local; the URL (and so the list) follows after a pause. */
function SearchBox({ q, onSearch }: { q: string | undefined; onSearch: (q: string | undefined) => void }) {
  const [text, setText] = useState(q ?? '')
  // The last value this box put in the URL, to tell its own echo from the Back button.
  const [pushed, setPushed] = useState(q)
  const [seen, setSeen] = useState(q)
  const [timer, setTimer] = useState<ReturnType<typeof setTimeout>>()
  if (q !== seen) {
    setSeen(q)
    if (q !== pushed) {
      setText(q ?? '')
      setPushed(q)
    }
  }

  const type = (value: string) => {
    setText(value)
    clearTimeout(timer)
    setTimer(
      setTimeout(() => {
        const next = value.trim() || undefined
        setPushed(next)
        onSearch(next)
      }, 250),
    )
  }

  // Clearing takes effect at once, not after the typing pause.
  const input = useRef<HTMLInputElement>(null)
  const clear = () => {
    clearTimeout(timer)
    setText('')
    if (pushed !== undefined) {
      setPushed(undefined)
      onSearch(undefined)
    }
    input.current?.focus()
  }

  return (
    <InputGroup className="flex-1">
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      <InputGroupInput
        ref={input}
        type="search"
        placeholder="Search names"
        aria-label="Search names"
        // Our own clear button replaces the browser's, which not every browser draws.
        className="[&::-webkit-search-cancel-button]:appearance-none"
        value={text}
        onChange={(e) => type(e.target.value)}
      />
      {text && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={clear}>
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

// An item standing for "any name containing what was typed", as opposed to a name picked.
const CONTAINS = '\u0000'
const isContains = (item: string) => item.startsWith(CONTAINS)
const textOf = (item: string) => (isContains(item) ? item.slice(CONTAINS.length) : item)

/** The list's names, those the other filters leave videos for first. */
const byMatching = (facets: Facet[]) =>
  [...facets].sort((a, b) => Number(a.matching === 0) - Number(b.matching === 0)).map((f) => f.name)

/** One choice in a filter's list: a name with its number of videos ("12"; while filters are set,
 * how many of the videos they leave have it, then all of them: "3 (12)"), or the text to search for. */
function PickItem({ item, facet }: { item: string; facet: Facet | undefined }) {
  return (
    <ComboboxItem value={item} className={cn(facet?.matching === 0 && 'text-muted-foreground')}>
      {isContains(item) ? (
        <span>
          Any containing <q className="font-medium">{textOf(item)}</q>
        </span>
      ) : (
        item
      )}
      {facet && (
        <span className="text-muted-foreground ml-auto shrink-0 text-xs whitespace-nowrap tabular-nums">
          {facet.matching == null ? facet.count : `${facet.matching} (${facet.count})`}
        </span>
      )}
    </ComboboxItem>
  )
}

/** The people a video has to have, all of them: names picked from the library's list, each a
 * chip, and at most one text to match part of a name ("Any containing …", as in PickFilter). */
function PeopleFilter({
  facets,
  picked,
  has,
  onPick,
}: {
  facets: Facet[]
  picked: string[]
  has: string | undefined
  onPick: (names: string[], has: string | undefined) => void
}) {
  const [typed, setTyped] = useState('')
  const anchor = useComboboxAnchor()
  const selected = has ? [...picked, CONTAINS + has] : picked
  const text = typed.trim()
  const offer = text && text !== has ? [CONTAINS + text] : []
  const items = [...new Set([...offer, ...selected, ...byMatching(facets)])]
  const byName = new Map(facets.map((f) => [f.name, f]))

  return (
    <Field>
      <FieldLabel htmlFor="library-person">People</FieldLabel>
      <Combobox<string, true>
        multiple
        items={items}
        value={selected}
        autoHighlight
        itemToStringLabel={textOf}
        inputValue={typed}
        onInputValueChange={setTyped}
        onValueChange={(next) => {
          setTyped('')
          // A new text to match takes the old one's place.
          const texts = next.filter(isContains).map(textOf)
          onPick(
            next.filter((item) => !isContains(item)),
            texts.at(-1),
          )
        }}
      >
        <ComboboxChips ref={anchor} className="w-full">
          {selected.map((item) => (
            <ComboboxChip key={item} aria-label={textOf(item)} className="max-w-full">
              <span className="truncate">{isContains(item) ? <q>{textOf(item)}</q> : item}</span>
            </ComboboxChip>
          ))}
          <ComboboxChipsInput
            id="library-person"
            className={cn(selected.length > 0 && 'min-w-8')}
            placeholder={selected.length ? '' : 'Everyone'}
            autoComplete="off"
            spellCheck={false}
          />
        </ComboboxChips>
        <ComboboxContent anchor={anchor} className="min-w-[max(var(--anchor-width),15rem)]">
          <ComboboxEmpty>No person matches</ComboboxEmpty>
          <ComboboxList>{(item: string) => <PickItem key={item} item={item} facet={byName.get(item)} />}</ComboboxList>
        </ComboboxContent>
      </Combobox>
      {has && <FieldDescription>Any person containing “{has}”</FieldDescription>}
    </Field>
  )
}

/** A collection chosen from the library's list, by exactly that name; or, with the
 * first item while typing ("Any containing …", Enter takes it), every name containing what
 * was typed: a partial name, or one the list doesn't have. Clearing it (or "x") means
 * all of them. */
function PickFilter({
  label,
  allLabel,
  facets,
  value,
  has,
  onPick,
}: {
  label: string
  allLabel: string
  facets: Facet[]
  value: string | undefined
  has: string | undefined
  /** A name picked (`name`), or text to match part of a name (`has`); neither: all. */
  onPick: (name: string | undefined, has: string | undefined) => void
}) {
  const [typed, setTyped] = useState('')
  const names = byMatching(facets)
  const selected = value ?? (has ? CONTAINS + has : null)
  // A name from the URL that the library no longer has still shows, so it can be cleared.
  const kept = selected && !names.includes(selected) ? [selected] : []
  const text = typed.trim()
  const offer = text && text !== (selected && textOf(selected)) ? [CONTAINS + text] : []
  const items = [...new Set([...offer, ...kept, ...names])]
  const byName = new Map(facets.map((f) => [f.name, f]))
  const id = `library-${label.toLowerCase()}`

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox<string>
        items={items}
        value={selected}
        autoHighlight
        itemToStringLabel={textOf}
        onInputValueChange={setTyped}
        onValueChange={(item) => {
          if (!item) onPick(undefined, undefined)
          else if (isContains(item)) onPick(undefined, textOf(item))
          else onPick(item, undefined)
        }}
      >
        <ComboboxInput
          id={id}
          placeholder={allLabel}
          showClear
          autoComplete="off"
          spellCheck={false}
          className="w-full"
        />
        <ComboboxContent className="min-w-[max(var(--anchor-width),15rem)]">
          <ComboboxEmpty>No {label.toLowerCase()} matches</ComboboxEmpty>
          <ComboboxList>{(item: string) => <PickItem key={item} item={item} facet={byName.get(item)} />}</ComboboxList>
        </ComboboxContent>
      </Combobox>
      {has && !value && <FieldDescription>Any {label.toLowerCase()} containing this</FieldDescription>}
    </Field>
  )
}
