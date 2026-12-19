import { ArrowDown, ArrowUp, Search, SlidersHorizontal, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PRIMARY_ACTION } from '@/lib/dialog-shortcuts'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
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
  activeFilters,
  takesFilters,
  takesSearch,
  type FilterPatch,
  type LibrarySearch,
  type Sort,
} from './search'

const ANY = 'any'
const SORT_ITEMS = SORTS.map((value) => ({ value, label: SORT_LABEL[value] }))
const RESOLUTION_ITEMS = [{ value: ANY, label: 'Any resolution' }, ...RESOLUTIONS.map((r) => ({ value: r, label: r }))]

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
 * always shown from `md`) person, collection, resolution and sort. Person and collection are
 * picked from the library's own lists, so the server matches exactly what was picked; or
 * searched for as typed ("Any containing …"), matching every name that contains it.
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
                    tag: undefined,
                    sort: undefined,
                    order: undefined,
                  })
              : undefined
          }
        >
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <PickFilter
              label="Person"
              allLabel="Everyone"
              facets={people}
              value={search.person}
              has={search.person_has}
              onPick={(person, has) => onChange({ person, person_has: has })}
            />
            <PickFilter
              label="Collection"
              allLabel="All collections"
              facets={collections}
              value={search.collection}
              has={search.collection_has}
              onPick={(collection, has) => onChange({ collection, collection_has: has })}
            />
            <Field>
              <FieldLabel htmlFor="library-resolution">Resolution</FieldLabel>
              {/* Like the person and collection boxes: an x takes the chevron's place once one is picked. */}
              <div className="relative">
                <Select
                  items={RESOLUTION_ITEMS}
                  value={search.resolution ?? ANY}
                  onValueChange={(v) => onChange({ resolution: v === ANY ? undefined : (v ?? undefined) })}
                >
                  <SelectTrigger
                    id="library-resolution"
                    className={cn('w-full', search.resolution && '[&>svg:last-child]:invisible')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RESOLUTION_ITEMS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {search.resolution && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Clear resolution"
                    className="absolute top-1/2 right-2 -translate-y-1/2"
                    onClick={() => onChange({ resolution: undefined })}
                  >
                    {/* The size of the person and collection boxes' x. */}
                    <X className="size-4" />
                  </Button>
                )}
              </div>
            </Field>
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

/** A person or collection chosen from the library's list, by exactly that name; or, with the
 * first item while typing ("Any containing …", Enter takes it), every name containing what
 * was typed: a partial name, or one the list doesn't have. Clearing it (or "x") means
 * everyone. */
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
  /** A name picked (`name`), or text to match part of a name (`has`); neither: everyone. */
  onPick: (name: string | undefined, has: string | undefined) => void
}) {
  const [typed, setTyped] = useState('')
  const names = facets.map((f) => f.name)
  const selected = value ?? (has ? CONTAINS + has : null)
  // A name from the URL that the library no longer has still shows, so it can be cleared.
  const kept = selected && !names.includes(selected) ? [selected] : []
  const text = typed.trim()
  const offer = text && text !== (selected && textOf(selected)) ? [CONTAINS + text] : []
  const items = [...new Set([...offer, ...kept, ...names])]
  const counts = new Map(facets.map((f) => [f.name, f.count]))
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
        <ComboboxContent className="min-w-(--anchor-width)">
          <ComboboxEmpty>No {label.toLowerCase()} matches</ComboboxEmpty>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                {isContains(item) ? (
                  <span>
                    Any containing <q className="font-medium">{textOf(item)}</q>
                  </span>
                ) : (
                  item
                )}
                {counts.has(item) && (
                  <span className="text-muted-foreground ml-auto text-xs tabular-nums">{counts.get(item)}</span>
                )}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {has && !value && <FieldDescription>Any {label.toLowerCase()} containing this</FieldDescription>}
    </Field>
  )
}
