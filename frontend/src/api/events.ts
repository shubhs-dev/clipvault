import type { QueryClient } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { handleUnauthorized } from './client'
import { endpoints } from './endpoints'
import { keys } from './keys'
import type { State } from './models'

const mergesDone = (state: State) => state.pipeline?.merges.filter((m) => m.state === 'done').length ?? 0
const lastResult = (state: State) => state.pipeline?.recent[0]?.at

/** The pipeline filing a video, a merge finishing or a file parked for review changes what
 * the Library and Review screens list: refetch what is on screen (and mark the rest stale). */
function refreshLibraryOnChange(queryClient: QueryClient, before: State | undefined, after: State): void {
  if (!before) return
  if (mergesDone(before) !== mergesDone(after) || lastResult(before) !== lastResult(after)) {
    void queryClient.invalidateQueries({ queryKey: keys.libraryAll })
  }
  // The server judges copies by the preference: ask again for whatever shows its word.
  if (before.review_count !== after.review_count || before.copy_preference !== after.copy_preference) {
    void queryClient.invalidateQueries({ queryKey: keys.review })
    void queryClient.invalidateQueries({ queryKey: keys.libraryAll })
  }
}

/**
 * Write one `/api/events` message into the Query cache.
 *
 * The server sends its whole state every time; setQueryData's structural sharing keeps the
 * identity of every part that did not change, so a download row's component re-renders only
 * when its own row did ("update in place, never rebuild": a button replaced between
 * mousedown and mouseup gets no click).
 */
export function applyState(queryClient: QueryClient, state: State): void {
  refreshLibraryOnChange(queryClient, queryClient.getQueryData<State>(keys.state), state)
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
  queryClient.setQueryData(keys.connected, true)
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
  /** Called when the stream drops, to find out whether the session ended (an EventSource
   * can't see a 401): asks /api/me. */
  probeUnauthorized?: () => Promise<boolean>
  onUnauthorized?: () => void
  minDelay?: number
  maxDelay?: number
}

async function defaultProbe(): Promise<boolean> {
  try {
    return !(await endpoints.me()).logged_in
  } catch {
    return false // the server is down or restarting: keep retrying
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
        applyState(queryClient, JSON.parse(event.data) as State)
      } catch {
        // A malformed message is skipped; the next one is a full state anyway.
      }
    }
    current.onerror = () => {
      queryClient.setQueryData(keys.connected, false)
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
