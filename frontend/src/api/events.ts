import type { QueryClient } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { handleUnauthorized } from './client'
import { keys } from './keys'
import type { AppState } from './types'

/**
 * Write one `/api/events` message into the Query cache.
 *
 * The server sends its whole state every time; setQueryData's structural sharing keeps the
 * identity of every part that did not change, so a download row's component re-renders only
 * when its own row did ("update in place, never rebuild": a button replaced between
 * mousedown and mouseup gets no click).
 */
export function applyState(queryClient: QueryClient, state: AppState): void {
  queryClient.setQueryData(keys.state, state)
  queryClient.setQueryData(
    keys.downloadIds,
    state.downloads.map((d) => d.id),
  )
  const seen = new Set<number>()
  for (const row of state.downloads) {
    seen.add(row.id)
    queryClient.setQueryData(keys.download(row.id), row)
  }
  // Rows the server no longer lists (cleared) leave the cache.
  for (const query of queryClient.getQueriesData({ queryKey: ['downloads', 'row'] })) {
    const id = query[0][2] as number
    if (!seen.has(id)) queryClient.removeQueries({ queryKey: keys.download(id), exact: true })
  }
  queryClient.setQueryData(keys.overall, state.overall)
  queryClient.setQueryData(keys.pipeline, state.pipeline)
  queryClient.setQueryData(keys.reviewCount, state.review_count)
}

export interface EventSourceLike {
  onopen: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent<string>) => void) | null
  onerror: ((event: Event) => void) | null
  close(): void
}

export interface ConnectOptions {
  url?: string
  createSource?: (url: string) => EventSourceLike
  /** Called when the stream drops, to find out whether the session ended (EventSource
   * can't see a 401 itself). Resolves true when the server answers 401. */
  probeUnauthorized?: () => Promise<boolean>
  onUnauthorized?: () => void
  minDelay?: number
  maxDelay?: number
}

async function defaultProbe(): Promise<boolean> {
  try {
    return (await fetch('/api/state', { credentials: 'same-origin' })).status === 401
  } catch {
    return false
  }
}

/** Open the event stream and keep it open, reconnecting with exponential backoff. */
export function connectEvents(queryClient: QueryClient, options: ConnectOptions = {}): () => void {
  const {
    url = '/api/events',
    createSource = (u) => new EventSource(u),
    probeUnauthorized = defaultProbe,
    onUnauthorized = handleUnauthorized,
    minDelay = 1000,
    maxDelay = 30_000,
  } = options
  let source: EventSourceLike | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let delay = minDelay
  let closed = false

  const open = () => {
    if (closed) return
    const current = createSource(url)
    source = current
    current.onopen = () => {
      delay = minDelay
    }
    current.onmessage = (event) => {
      delay = minDelay
      try {
        applyState(queryClient, JSON.parse(event.data) as AppState)
      } catch {
        // A malformed message is skipped; the next one is a full state anyway.
      }
    }
    current.onerror = () => {
      current.close()
      if (source === current) source = null
      void probeUnauthorized().then((unauthorized) => {
        if (closed) return
        if (unauthorized) {
          onUnauthorized()
          return
        }
        timer = setTimeout(open, delay)
        delay = Math.min(delay * 2, maxDelay)
      })
    }
  }

  open()
  return () => {
    closed = true
    clearTimeout(timer)
    source?.close()
    source = null
  }
}

/** Mount once, near the root: owns the app's single EventSource. */
export function useEvents(): void {
  const queryClient = useQueryClient()
  useEffect(() => connectEvents(queryClient), [queryClient])
}
