import { getRouteApi } from '@tanstack/react-router'
import { useState } from 'react'
import type { PartGroup, Video } from '@/api/models'
import { useLibrary, usePipeline } from '@/api/queries'
import { MergeJobs } from '@/components/merge-jobs'
import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { humanSize } from '@/lib/format'
import { CardGrid } from './card-grid'
import { DuplicateGroups } from './duplicates'
import { FilterBar } from './filters'
import { LoadMore } from './load-more'
import { MergeDialog, type MergeRequest } from './merge-dialog'
import { PartsView } from './parts-view'
import { toQuery, type FilterPatch } from './search'
import { VideoCard } from './video-card'
import { VideoDialog } from './video-dialog'

const route = getRouteApi('/_app/library')

export function LibraryPage() {
  // Filters, view and the open video live in the URL (`/library?person=…`): bookmarkable, and
  // Back steps through them.
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const view = search.view ?? 'all'

  const [merge, setMerge] = useState<MergeRequest | null>(null)
  // Ticked by hand to merge, by id, in the order picked.
  const [picked, setPicked] = useState<Map<number, Video>>(new Map())

  // Merges queued from here run on the pipeline: their progress is part of the live state.
  const merges = usePipeline()?.merges ?? []
  const library = useLibrary(toQuery(search))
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

  return (
    <>
      <PageHeader title="Library" />
      <PageBody className="mx-auto w-full max-w-7xl">
        {merges.length > 0 && (
          <Card size="sm">
            <CardContent>
              <MergeJobs merges={merges} />
            </CardContent>
          </Card>
        )}
        <FilterBar
          search={search}
          onChange={change}
          people={last?.people ?? []}
          collections={last?.collections ?? []}
          desc={last?.desc}
        />

        {view === 'parts' ? (
          <PartsView onOpen={open} onMerge={(group: PartGroup) => setMerge({ members: group.members, gaps: group.gaps })} />
        ) : library.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : library.error ? (
          <p className="text-destructive text-sm">{library.error.message}</p>
        ) : (
          <>
            <p className="text-muted-foreground text-sm" aria-live="polite">
              {last && `${last.total} shown of ${last.library.videos} videos · ${humanSize(last.library.size)} in the library`}
            </p>
            {videos.length === 0 ? (
              <p className="text-muted-foreground text-sm">Nothing matches.</p>
            ) : view === 'duplicates' ? (
              <DuplicateGroups videos={videos} onOpen={open} />
            ) : (
              <CardGrid label="Videos">
                {videos.map((v) => (
                  <VideoCard
                    key={v.path}
                    video={v}
                    onOpen={open}
                    selected={v.id != null && picked.has(v.id)}
                    onSelect={select}
                  />
                ))}
              </CardGrid>
            )}
            {library.hasNextPage && <LoadMore loading={library.isFetchingNextPage} onLoad={() => void library.fetchNextPage()} />}
          </>
        )}

        {picked.size > 0 && view !== 'parts' && (
          <div
            role="region"
            aria-label="Selection"
            className="bg-card sticky bottom-20 z-10 flex items-center gap-2 rounded-lg border p-2 shadow-md md:bottom-4"
          >
            <span className="px-1 text-sm">{picked.size} selected</span>
            <Button
              type="button"
              className="ml-auto"
              disabled={picked.size < 2}
              onClick={() => setMerge({ members: [...picked.values()], gaps: [] })}
            >
              Merge selected…
            </Button>
            <Button type="button" variant="outline" onClick={() => setPicked(new Map())}>
              Clear
            </Button>
          </div>
        )}

        {search.video != null && (
          <VideoDialog
            key={search.video}
            id={search.video}
            onClose={() => void navigate({ search: (prev) => ({ ...prev, video: undefined }) })}
            onTag={(tag) => void navigate({ search: (prev) => ({ ...prev, tag, video: undefined }) })}
          />
        )}
        {merge && (
          <MergeDialog
            request={merge}
            onClose={() => setMerge(null)}
            onQueued={() => setPicked(new Map())}
          />
        )}
      </PageBody>
    </>
  )
}
