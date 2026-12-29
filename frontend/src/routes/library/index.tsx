import { getRouteApi } from '@tanstack/react-router'
import { useEffect, useState, type ReactNode } from 'react'
import { SearchX } from 'lucide-react'
import type { PartGroup, Video } from '@/api/models'
import { useLibrary } from '@/api/queries'
import { DiskMeter } from '@/components/disk-meter'
import { EmptyState } from '@/components/empty-state'
import { PageBody, PageHeader } from '@/components/page-header'
import { DiskAwayNotice } from '@/components/storage-notices'
import { PendingPanel } from '@/components/pending/pending-panel'
import { PageTabs } from '@/components/page-tabs'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TabsContent } from '@/components/ui/tabs'
import { humanSize } from '@/lib/format'
import { rememberLibrarySearch } from '@/lib/library-memory'
import { LIBRARY_TAB_LABEL, LIBRARY_TABS } from '@/lib/tabs'
import { CardGrid, type GridSize } from './card-grid'
import { DuplicatesView } from './duplicates'
import { FilterBar } from './filters'
import { OnTheWayButton } from './in-progress'
import { useLayout } from './layout'
import { LayoutSwitch } from './layout-switch'
import { LoadMore } from './load-more'
import { CompareDialog } from './compare-dialog'
import { MergeDialog, type MergeRequest } from './merge-dialog'
import { PartsView } from './parts-view'
import { isList, toQuery, type FilterPatch, type Sort } from './search'
import { SelectionBar } from './selection-bar'
import { VideoCard } from './video-card'
import { VideoDialog } from './video-dialog'
import { VideoTable } from './video-table'

const route = getRouteApi('/_app/library')

export function LibraryPage() {
  // Filters, view and the open video live in the URL (`/library?person=…`): bookmarkable, and
  // Back steps through them.
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const view = search.view ?? 'all'

  const [layout, setLayout] = useLayout()
  const listed = isList(view)

  const [merge, setMerge] = useState<MergeRequest | null>(null)
  // Two ticked videos open side by side.
  const [compare, setCompare] = useState<[number, number] | null>(null)
  // Ticked by hand to merge, by id, in the order picked.
  const [picked, setPicked] = useState<Map<number, Video>>(new Map())

  // Remembered for the nav links, so coming back finds the same tab, sort and filters.
  useEffect(() => rememberLibrarySearch(search), [search])

  const library = useLibrary(toQuery(search), listed)
  const pages = library.data?.pages ?? []
  const last = pages.at(-1)
  const videos = pages.flatMap((p) => p.videos)

  const change = (patch: FilterPatch, options?: { replace?: boolean }) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: options?.replace })
  const open = (video: Video) => {
    if (video.id != null) void navigate({ search: (prev) => ({ ...prev, video: video.id ?? undefined }) })
  }
  const select = (video: Video, on: boolean) =>
    setPicked((prev) => {
      const next = new Map(prev)
      if (on && video.id != null) next.set(video.id, video)
      else if (video.id != null) next.delete(video.id)
      return next
    })
  const isPicked = (video: Video) => video.id != null && picked.has(video.id)
  const unpick = (ids?: number[]) =>
    setPicked((prev) => {
      if (!ids) return new Map()
      const next = new Map(prev)
      for (const id of ids) next.delete(id)
      return next
    })
  const filtered = Boolean(
    search.q ||
    search.person ||
    search.person_has ||
    search.collection ||
    search.collection_has ||
    search.resolution ||
    search.subtitles ||
    search.tag,
  )
  const clearFilters = () =>
    change({
      q: undefined,
      person: undefined,
      person_has: undefined,
      collection: undefined,
      collection_has: undefined,
      resolution: undefined,
      subtitles: undefined,
      tag: undefined,
    })

  let body: ReactNode
  if (view === 'parts')
    body = (
      <PartsView onOpen={open} onMerge={(group: PartGroup) => setMerge({ members: group.members, gaps: group.gaps })} />
    )
  else if (view === 'duplicates')
    body = (
      <DuplicatesView
        q={search.q}
        sort={search.sets ?? 'space'}
        onSort={(sets) => change({ sets: sets === 'space' ? undefined : sets }, { replace: true })}
        onOpen={open}
      />
    )
  else if (library.isPending) body = <Skeleton className="h-40 w-full" />
  else if (library.error) body = <p className="text-destructive text-sm">{library.error.message}</p>
  else
    body = (
      <>
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {last &&
            `${last.total} shown of ${last.library.videos} videos · ${humanSize(last.library.size)} in the library`}
        </p>
        {videos.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title={filtered ? 'Nothing matches' : view === 'unnamed' ? 'Nothing badly named' : 'No videos yet'}
            description={filtered ? 'No video here matches the search and filters.' : undefined}
          >
            {filtered && (
              <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </EmptyState>
        ) : layout === 'list' ? (
          <VideoTable
            videos={videos}
            onOpen={open}
            isSelected={isPicked}
            onSelect={select}
            onFacet={(patch) => change(patch)}
            sort={(last?.sort ?? 'name') as Sort}
            desc={last?.desc}
            onSort={(patch) => change(patch)}
          />
        ) : (
          <CardGrid label="Videos" size={layout.slice(5) as GridSize}>
            {videos.map((v) => (
              <VideoCard
                key={v.path}
                video={v}
                onOpen={open}
                selected={isPicked(v)}
                onSelect={select}
                onFacet={(patch) => change(patch)}
              />
            ))}
          </CardGrid>
        )}
        {library.hasNextPage && (
          <LoadMore loading={library.isFetchingNextPage} onLoad={() => void library.fetchNextPage()} />
        )}
      </>
    )

  return (
    <>
      <PageHeader title="Library">
        <OnTheWayButton />
      </PageHeader>
      <PageBody className="mx-auto w-full max-w-7xl">
        {/* Phones have no sidebar in view: a disk running low shows here instead. */}
        <DiskMeter className="md:hidden" onlyWarnings />
        <DiskAwayNotice page="library" />
        <PendingPanel />
        <PageTabs
          tabs={LIBRARY_TABS.map((value) => ({ value, label: LIBRARY_TAB_LABEL[value] }))}
          value={view}
          param="view"
          actions={listed ? <LayoutSwitch value={layout} onChange={setLayout} /> : undefined}
        >
          {LIBRARY_TABS.map((value) => (
            <TabsContent key={value} value={value} className="mt-4 flex flex-col gap-4">
              {value === view && (
                <>
                  <FilterBar
                    search={search}
                    onChange={change}
                    people={last?.people ?? []}
                    collections={last?.collections ?? []}
                    desc={last?.desc}
                  />
                  {body}
                </>
              )}
            </TabsContent>
          ))}
        </PageTabs>

        {picked.size > 0 && listed && (
          <SelectionBar
            picked={picked}
            onClear={unpick}
            onMerge={() => setMerge({ members: [...picked.values()], gaps: [] })}
            onCompare={() => {
              const [a, b] = [...picked.keys()]
              if (a !== undefined && b !== undefined) setCompare([a, b])
            }}
          />
        )}

        {search.video != null && (
          <VideoDialog
            key={search.video}
            id={search.video}
            onClose={() => void navigate({ search: (prev) => ({ ...prev, video: undefined }) })}
            onFacet={(patch) =>
              void navigate({
                // Duplicates and Parts take no filters: from there the click goes to the list.
                search: (prev) => ({
                  ...prev,
                  ...patch,
                  view: isList(prev.view) ? prev.view : undefined,
                  video: undefined,
                }),
              })
            }
          />
        )}
        {compare && <CompareDialog ids={compare} onClose={() => setCompare(null)} onTrashed={(id) => unpick([id])} />}
        {merge && <MergeDialog request={merge} onClose={() => setMerge(null)} onQueued={() => setPicked(new Map())} />}
      </PageBody>
    </>
  )
}
