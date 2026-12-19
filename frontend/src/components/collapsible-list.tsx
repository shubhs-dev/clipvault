import { ChevronDown, ChevronUp, Search } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { ItemGroup } from '@/components/ui/item'
import { cn } from '@/lib/utils'

/** How many a list shows before "Show all". */
export const COLLAPSED_COUNT = 5
/** From how many a list offers a filter box. */
export const FILTER_FROM = 10

interface CollapsibleListProps<T> {
  items: readonly T[]
  /** One item: an `Item` with role="listitem", keyed. */
  render: (item: T, index: number) => ReactNode
  /** The list's accessible name. */
  label: string
  /** An item's text to filter by; given, a long list gets a filter box. */
  filterText?: (item: T) => string
  /** How many show while collapsed. */
  limit?: number
  className?: string
}

/**
 * A list that can grow long (remembered names, files waiting, downloads on their way): the
 * first few, then "Show all N"; from FILTER_FROM items a filter box too. A list that is its
 * page's whole content (the Library, the download queue) pages or tabs instead.
 */
export function CollapsibleList<T>({
  items,
  render,
  label,
  filterText,
  limit = COLLAPSED_COUNT,
  className,
}: CollapsibleListProps<T>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const id = useId()

  const filtering = filterText !== undefined && items.length >= FILTER_FROM
  const needle = query.trim().toLocaleLowerCase()
  const matching =
    filtering && needle ? items.filter((item) => filterText(item).toLocaleLowerCase().includes(needle)) : items
  // A filter shows every match: it is already the short list asked for.
  const collapsed = !open && !needle && matching.length > limit
  const shown = collapsed ? matching.slice(0, limit) : matching

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {filtering && (
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={`Filter ${label.toLocaleLowerCase()}`}
            placeholder={`Filter ${items.length}…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </InputGroup>
      )}
      {needle && matching.length === 0 ? (
        <p className="text-muted-foreground text-sm italic">Nothing matches.</p>
      ) : (
        <ItemGroup id={id} role="list" aria-label={label} className="gap-2">
          {shown.map((item) => render(item, items.indexOf(item)))}
        </ItemGroup>
      )}
      {!needle && matching.length > limit && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
          {open ? 'Show fewer' : `Show all ${matching.length}`}
        </Button>
      )}
    </div>
  )
}
