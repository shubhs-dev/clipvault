import { keepPreviousData, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { endpoints } from './endpoints'
import { keys } from './keys'
import type { DownloadRow, DuplicatesQuery, LibraryQuery, Overall, PendingEdit, Pipeline, State } from './models'

/**
 * Read a value `useEvents()` keeps in the cache. The query never fetches by itself
 * (`enabled: false`); it only subscribes, so the component re-renders when that one
 * cache entry changes.
 */
function useLive<T>(queryKey: readonly unknown[]): T | undefined {
  return useQuery<T>({
    queryKey,
    queryFn: () => Promise.reject(new Error('live value: filled by useEvents()')),
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data
}

export const useLiveState = () => useLive<State>(keys.state)

/** Part of the live state. `select`'s result is structurally shared, so the component
 * re-renders only when that part changes; pass a function defined outside the component. */
export function useLiveSelect<T>(select: (state: State) => T): T | undefined {
  return useQuery({
    queryKey: keys.state,
    queryFn: (): Promise<State> => Promise.reject(new Error('live value: filled by useEvents()')),
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
    select,
  }).data
}
export const useConnected = () => useLive<boolean>(keys.connected)
export const useDownloadIds = () => useLive<number[]>(keys.downloadIds)
export const useDownload = (id: number) => useLive<DownloadRow>(keys.download(id))
export const useOverall = () => useLive<Overall>(keys.overall)
export const usePipeline = () => useLive<Pipeline | null>(keys.pipeline)
export const useReviewCount = () => useLive<number>(keys.reviewCount)

/** Whether this browser is logged in, and whether it's on the Mac itself (Open/Reveal). The
 * router checks it before every page; a 401 from any call or the event stream resets it. */
export const meQuery = queryOptions({ queryKey: keys.me, queryFn: endpoints.me, staleTime: Infinity })

/** The library list, a page at a time: `fetchNextPage` appends the API's next `offset`. The
 * filters are part of the key, so a change starts again from the first page. Within one view
 * the old list stays on screen until the new one arrives; a different view starts empty, since
 * another view's list would pass for this one's. */
export const useLibrary = (query: LibraryQuery, enabled = true) =>
  useInfiniteQuery({
    enabled,
    queryKey: keys.library(query),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => endpoints.library({ ...query, offset: String(pageParam) }),
    getNextPageParam: (last) => {
      const next = last.offset + last.videos.length
      return last.videos.length > 0 && next < last.total ? next : undefined
    },
    placeholderData: (previous, previousQuery) =>
      (previousQuery?.queryKey[2] as LibraryQuery | undefined)?.view === query.view
        ? keepPreviousData(previous)
        : undefined,
  })

export const useLibraryVideo = (id: number) =>
  useQuery({ queryKey: keys.libraryVideo(id), queryFn: () => endpoints.video(id) })

/** The duplicate sets, a page of whole sets at a time. */
export const useDuplicates = (query: DuplicatesQuery) =>
  useInfiniteQuery({
    queryKey: keys.duplicates(query),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => endpoints.duplicates({ ...query, offset: pageParam }),
    getNextPageParam: (last) => {
      const next = last.offset + last.sets.length
      return last.sets.length > 0 && next < last.total ? next : undefined
    },
    placeholderData: keepPreviousData,
  })

export const usePartGroups = (enabled = true) => useQuery({ queryKey: keys.parts, queryFn: endpoints.parts, enabled })

const pendingState = (s: State) => s.pending ?? null
const NONE: PendingEdit[] = []

/** The edits waiting for the library's disk, read again whenever the live state says the list
 * changed. Asks nothing while there are none. */
export function usePending<T = PendingEdit[]>(select?: (edits: PendingEdit[]) => T) {
  const live = useLiveSelect(pendingState)
  const some = (live?.count ?? 0) > 0
  return useQuery({
    queryKey: keys.pending(some ? live?.revision : undefined),
    queryFn: some ? endpoints.pending.list : () => Promise.resolve(NONE),
    enabled: live != null,
    // The old list stays up while the new one loads, so badges don't blink; not once it's empty.
    placeholderData: some ? keepPreviousData : undefined,
    select,
  })
}

/** The pending edit of one video, if it has one. */
export const usePendingFor = (id: number | null) =>
  usePending((edits) => edits.find((e) => e.videos.some((v) => v.id === id)) ?? null).data ?? null

export const useReviewItems = () => useQuery({ queryKey: keys.review, queryFn: endpoints.review })
