import { useQuery } from '@tanstack/react-query'
import { endpoints } from './client'
import { keys } from './keys'
import type { Download, LibraryQuery, Overall, Pipeline } from './types'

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

export const useDownloadIds = () => useLive<number[]>(keys.downloadIds)
export const useDownload = (id: number) => useLive<Download>(keys.download(id))
export const useOverall = () => useLive<Overall>(keys.overall)
export const usePipeline = () => useLive<Pipeline | null>(keys.pipeline)
export const useReviewCount = () => useLive<number>(keys.reviewCount)

export const useLibrary = (query: LibraryQuery) =>
  useQuery({ queryKey: keys.library(query), queryFn: () => endpoints.library(query) })

export const useReviewItems = () =>
  useQuery({ queryKey: keys.review, queryFn: () => endpoints.review().then((r) => r.items) })
