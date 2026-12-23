import { ArrowDown, ArrowUp } from 'lucide-react'
import type { Video } from '@/api/models'
import { Hint } from '@/components/hint'
import { PendingBadge } from '@/components/pending/pending-badge'
import { Thumbnail } from '@/components/thumbnail'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { humanDuration, humanSize, shortDate } from '@/lib/format'
import { FacetButton } from './facet-button'
import { RESOLUTIONS, type FilterPatch, type Sort } from './search'
import { VideoMenu } from './video-menu'

interface VideoTableProps {
  videos: Video[]
  onOpen: (video: Video) => void
  isSelected: (video: Video) => boolean
  onSelect: (video: Video, selected: boolean) => void
  onFacet: (patch: FilterPatch) => void
  /** The order the server sorted in (its answer), and a way to ask for another. */
  sort: Sort
  desc: boolean | undefined
  onSort: (patch: FilterPatch) => void
}

const added = (v: Video) => (v.added > 0 ? shortDate(new Date(v.added * 1000).toISOString()) : '')

/** The Library as a list: thumbnail, name, people, collection, resolution, size, length and
 * when it was added. A header sorts by its column (the server's `sort`); the sorted one again
 * flips the direction. A row opens its video; its facets set filters, its checkbox selects. */
export function VideoTable({ videos, onOpen, isSelected, onSelect, onFacet, sort, desc, onSort }: VideoTableProps) {
  const head = (column: Sort, label: string, className?: string) => {
    const active = sort === column
    const Arrow = desc ? ArrowDown : ArrowUp
    return (
      <TableHead className={className} aria-sort={active ? (desc ? 'descending' : 'ascending') : undefined}>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="-ml-2.5"
          onClick={() =>
            onSort(active ? { sort: column, order: desc ? 'asc' : 'desc' } : { sort: column, order: undefined })
          }
        >
          {label}
          {active && <Arrow data-icon="inline-end" aria-hidden />}
        </Button>
      </TableHead>
    )
  }

  return (
    <div className="rounded-xl border">
      <Table aria-label="Videos">
        <TableHeader>
          <TableRow>
            <TableHead className="w-10 pl-3">
              <span className="sr-only">Select</span>
            </TableHead>
            <TableHead className="w-28">
              <span className="sr-only">Thumbnail</span>
            </TableHead>
            {head('name', 'Name')}
            {head('people', 'People', 'hidden md:table-cell')}
            {head('collection', 'Collection', 'hidden md:table-cell')}
            {head('resolution', 'Resolution')}
            {head('size', 'Size', 'text-right')}
            {head('duration', 'Length', 'hidden text-right sm:table-cell')}
            {head('added', 'Added', 'hidden pr-4 lg:table-cell')}
          </TableRow>
        </TableHeader>
        <TableBody>
          {videos.map((v) => {
            const selected = isSelected(v)
            const people = v.people.map((person, i) => (
              <span key={person}>
                {i > 0 && ', '}
                <FacetButton
                  label={person}
                  title={`Show ${person}'s videos`}
                  filter={{ person }}
                  onClick={() => onFacet({ person })}
                />
              </span>
            ))
            const collection = v.collection && (
              <FacetButton
                label={v.collection}
                title={`Show the ${v.collection} collection`}
                filter={{ collection: v.collection }}
                onClick={() => onFacet({ collection: v.collection })}
              />
            )
            return (
              <VideoMenu
                key={v.path}
                video={v}
                onOpen={onOpen}
                selected={selected}
                onSelect={onSelect}
                onFacet={onFacet}
              >
                <TableRow
                  data-state={selected ? 'selected' : undefined}
                  className="cursor-pointer"
                  onClick={() => onOpen(v)}
                >
                  <TableCell className="pl-3" onClick={(e) => e.stopPropagation()}>
                    {v.id != null && (
                      <Checkbox
                        checked={selected}
                        onCheckedChange={(checked) => onSelect(v, checked)}
                        aria-label={`Select ${v.filename}`}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <Thumbnail video={v} className="w-24" />
                  </TableCell>
                  <TableCell className="max-w-80 min-w-48 whitespace-normal">
                    <Hint label={v.filename} delay={500}>
                      <button
                        type="button"
                        className="text-left font-medium break-words outline-none focus-visible:underline"
                      >
                        {v.complete ? v.title : v.filename}
                      </button>
                    </Hint>{' '}
                    <PendingBadge video={v} />
                    {(v.people.length > 0 || v.collection) && (
                      <div className="text-muted-foreground text-xs md:hidden">
                        {people}
                        {v.people.length > 0 && v.collection && ' · '}
                        {collection}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden max-w-48 whitespace-normal md:table-cell">
                    {people}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{collection}</TableCell>
                  <TableCell className="tabular-nums">
                    {(RESOLUTIONS as readonly string[]).includes(v.resolution) ? (
                      <FacetButton
                        label={v.resolution}
                        title={`Show ${v.resolution} videos`}
                        filter={{ resolution: v.resolution }}
                        onClick={() => onFacet({ resolution: v.resolution })}
                      />
                    ) : (
                      v.resolution
                    )}
                    {v.bit_depth > 8 && <span className="text-muted-foreground"> {v.bit_depth}-bit</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{v.size ? humanSize(v.size) : ''}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {v.duration ? humanDuration(v.duration) : ''}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden pr-4 tabular-nums lg:table-cell">
                    {added(v)}
                  </TableCell>
                </TableRow>
              </VideoMenu>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
