import { queryOptions, useQuery } from '@tanstack/react-query'
import { endpoints } from './endpoints'
import { keys } from './keys'
import type { DownloadRow, LibraryQuery, Overall, Pipeline, State } from './models'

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

export const useLibrary = (query: LibraryQuery) =>
  useQuery({ queryKey: keys.library(query), queryFn: () => endpoints.library(query) })

export const useReviewItems = () => useQuery({ queryKey: keys.review, queryFn: endpoints.review })
