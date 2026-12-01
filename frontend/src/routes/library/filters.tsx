import { ArrowDown, ArrowUp, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react'
import { useState } from 'react'
import type { Facet } from './facets'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@/components/ui/combobox'
import { Field, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  RESOLUTIONS,
  SCREENS,
  SCREEN_LABEL,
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
 * The Library's controls, all reading and writing the URL's search params: the views, a search
 * box, and (behind a "Filters" button on a phone, always open from `md`) person, collection,
 * resolution and sort. Person and collection are picked from the library's own lists, so the
 * server matches exactly what was picked.
 */
export function FilterBar({ search, onChange, people, collections, desc }: FilterBarProps) {
  const [open, setOpen] = useState(false)
  const active = activeFilters(search)
  const view = search.view ?? 'all'
  const filtering = takesFilters(search.view)

  return (
    <div className="flex flex-col gap-3">
      <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
        <ToggleGroup
          variant="outline"
          size="sm"
          value={[view]}
          // Pressing the pressed one would clear the group: a view is always chosen.
          onValueChange={(next) => next[0] && onChange({ view: next[0] as typeof view })}
          aria-label="Show"
        >
          {SCREENS.map((screen) => (
            <ToggleGroupItem key={screen} value={screen} className="shrink-0">
              {SCREEN_LABEL[screen]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {takesSearch(search.view) && (
        <div className="flex gap-2">
          <SearchBox q={search.q} onSearch={(q) => onChange({ q }, { replace: true })} />
          {filtering && (
            <Button
              type="button"
              variant="outline"
              className="md:hidden"
              aria-expanded={open}
              aria-controls="library-filters"
              onClick={() => setOpen((o) => !o)}
            >
              <SlidersHorizontal />
              Filters{active > 0 && ` (${active})`}
              <ChevronDown className={open ? 'rotate-180' : ''} />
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
        // From md the filters are always shown; below, the Filters button folds them away.
        <div id="library-filters" className={cn(open ? 'block' : 'hidden', 'md:block')}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <PickFilter
                label="Person"
                allLabel="Everyone"
                facets={people}
                value={search.person}
                onPick={(person) => onChange({ person })}
              />
              <PickFilter
                label="Collection"
                allLabel="All collections"
                facets={collections}
                value={search.collection}
                onPick={(collection) => onChange({ collection })}
              />
              <Field>
                <FieldLabel htmlFor="library-resolution">Resolution</FieldLabel>
                <Select
                  items={RESOLUTION_ITEMS}
                  value={search.resolution ?? ANY}
                  onValueChange={(v) => onChange({ resolution: v === ANY ? undefined : (v ?? undefined) })}
                >
                  <SelectTrigger id="library-resolution" className="w-full">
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
              </Field>
              <Field>
                <FieldLabel htmlFor="library-sort">Sort</FieldLabel>
                <div className="flex gap-2">
                  <Select
                    items={SORT_ITEMS}
                    value={search.sort ?? 'name'}
                    // A new order starts in its own natural direction, so `order` is dropped.
                    onValueChange={(sort) => onChange({ sort: (sort ?? undefined) as Sort | undefined, order: undefined })}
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
        </div>
      )}
    </div>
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

  return (
    <InputGroup className="flex-1">
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        placeholder="Search names"
        aria-label="Search names"
        value={text}
        onChange={(e) => type(e.target.value)}
      />
    </InputGroup>
  )
}

/** A person or collection chosen from the library's list, by exactly that name. Typing only
 * narrows the list; clearing it (or "x") means everyone. */
function PickFilter({
  label,
  allLabel,
  facets,
  value,
  onPick,
}: {
  label: string
  allLabel: string
  facets: Facet[]
  value: string | undefined
  onPick: (name: string | undefined) => void
}) {
  const names = facets.map((f) => f.name)
  // A name from the URL that the library no longer has still shows, so it can be cleared.
  const items = value && !names.includes(value) ? [value, ...names] : names
  const counts = new Map(facets.map((f) => [f.name, f.count]))
  const id = `library-${label.toLowerCase()}`

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox<string> items={items} value={value ?? null} onValueChange={(name) => onPick(name ?? undefined)}>
        <ComboboxInput id={id} placeholder={allLabel} showClear autoComplete="off" spellCheck={false} className="w-full" />
        <ComboboxContent className="min-w-(--anchor-width)">
          <ComboboxEmpty>No {label.toLowerCase()} matches</ComboboxEmpty>
          <ComboboxList>
            {(name: string) => (
              <ComboboxItem key={name} value={name}>
                {name}
                {counts.has(name) && <span className="text-muted-foreground ml-auto text-xs tabular-nums">{counts.get(name)}</span>}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  )
}
