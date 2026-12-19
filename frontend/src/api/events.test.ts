import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectEvents, type EventSourceLike } from './events'
import { json, stubApi } from '@/test/render'
import { keys } from './keys'
import type { DownloadRow, State } from './models'

class FakeSource implements EventSourceLike {
  static all: FakeSource[] = []
  onopen: EventSourceLike['onopen'] = null
  onmessage: EventSourceLike['onmessage'] = null
  onerror: EventSourceLike['onerror'] = null
  closed = false
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeSource.all.push(this)
  }
  close() {
    this.closed = true
  }
  send(state: State) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(state) }))
  }
}

const row = (id: number, percent: number): DownloadRow => ({
  id,
  url: `https://example.com/${id}`,
  name: `Clip ${id}`,
  page_title: '',
  status: 'downloading',
  error: '',
  file: '',
  library_path: '',
  added_at: '',
  fetching: false,
  percent,
  speed: '',
  eta: '',
})

const state = (downloads: DownloadRow[], review = 0): State => ({
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads,
  overall: {
    total: downloads.length,
    done: 0,
    running: downloads.length,
    queued: 0,
    failed: 0,
    naming: 0,
    percent: 0,
    speed: 0,
  },
  pipeline: null,
  review_count: review,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
})

beforeEach(() => {
  FakeSource.all = []
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('connectEvents', () => {
  it('writes each update into the cache, changing only the rows that changed', () => {
    const qc = new QueryClient()
    const stop = connectEvents(qc, { createSource: (u) => new FakeSource(u) })
    const source = FakeSource.all[0]!
    expect(source.url).toBe('/api/events')

    source.send(state([row(1, 10), row(2, 50)], 3))
    const second = qc.getQueryData<DownloadRow>(keys.download(2))
    expect(qc.getQueryData(keys.downloadIds)).toEqual([1, 2])
    expect(qc.getQueryData(keys.reviewCount)).toBe(3)

    source.send(state([row(1, 20), row(2, 50)], 3))
    expect(qc.getQueryData<DownloadRow>(keys.download(1))?.percent).toBe(20)
    expect(qc.getQueryData<DownloadRow>(keys.download(2))).toBe(second) // same object: no re-render

    source.send(state([row(2, 50)], 3))
    expect(qc.getQueryData(keys.download(1))).toBeUndefined()
    stop()
    expect(source.closed).toBe(true)
  })

  it('reconnects with a growing delay', async () => {
    const qc = new QueryClient()
    const stop = connectEvents(qc, {
      createSource: (u) => new FakeSource(u),
      probeUnauthorized: () => Promise.resolve(false),
      minDelay: 1000,
      maxDelay: 4000,
    })
    const fail = async () => {
      FakeSource.all.at(-1)!.onerror?.(new Event('error'))
      await vi.advanceTimersByTimeAsync(0)
    }
    await fail()
    expect(FakeSource.all).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(999)
    expect(FakeSource.all).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeSource.all).toHaveLength(2) // after 1 s
    await fail()
    await vi.advanceTimersByTimeAsync(1999)
    expect(FakeSource.all).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeSource.all).toHaveLength(3) // after a further 2 s
    stop()
  })

  it('sends the user to the login instead of reconnecting when the session ended', async () => {
    const onUnauthorized = vi.fn()
    connectEvents(new QueryClient(), {
      createSource: (u) => new FakeSource(u),
      probeUnauthorized: () => Promise.resolve(true),
      onUnauthorized,
    })
    FakeSource.all[0]!.onerror?.(new Event('error'))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(onUnauthorized).toHaveBeenCalledOnce()
    expect(FakeSource.all).toHaveLength(1)
  })

  it('asks /api/me whether the session ended when the stream drops', async () => {
    stubApi({ 'GET /api/me': () => json(200, { logged_in: false, local: true }) })
    const onUnauthorized = vi.fn()
    const qc = new QueryClient()
    connectEvents(qc, { createSource: (u) => new FakeSource(u), onUnauthorized })
    FakeSource.all[0]!.onerror?.(new Event('error'))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(onUnauthorized).toHaveBeenCalledOnce()
    expect(qc.getQueryData(keys.connected)).toBe(false)
  })
})

describe('refreshing the Library from the live state', () => {
  const withPipeline = (merges: number, recent = 1, review = 0): State => ({
    ...state([], review),
    pipeline: {
      state: 'idle',
      detail: '',
      paused: false,
      batch_total: 0,
      batch_done: 0,
      current: null,
      waiting: [],
      next_poll: null,
      settings: {},
      recent: Array.from({ length: recent }, (_, i) => ({
        file: 'a.mp4',
        status: 'sorted',
        reason: '',
        path: 'a.mp4',
        original_size: 1,
        compressed_size: 1,
        at: 100 + recent - i,
      })),
      merges: Array.from({ length: merges }, (_, id) => ({
        id,
        paths: ['a', 'b'],
        name: 'x',
        state: 'done' as const,
        detail: '',
        output: '',
      })),
    },
  })

  it('refetches the Library when a merge finishes or the pipeline files a video, not on every update', () => {
    const qc = new QueryClient()
    const stop = connectEvents(qc, { createSource: (u) => new FakeSource(u) })
    const source = FakeSource.all[0]!
    const invalidate = vi.spyOn(qc, 'invalidateQueries')

    source.send(withPipeline(0))
    expect(invalidate).not.toHaveBeenCalled() // the first state has nothing to compare with
    source.send(withPipeline(0))
    expect(invalidate).not.toHaveBeenCalled()
    source.send(withPipeline(1))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.libraryAll })
    invalidate.mockClear()
    source.send(withPipeline(1, 2))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.libraryAll })
    stop()
  })

  it('refetches Review when its count changes', () => {
    const qc = new QueryClient()
    const stop = connectEvents(qc, { createSource: (u) => new FakeSource(u) })
    const source = FakeSource.all[0]!
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    source.send(state([], 0))
    source.send(state([], 1))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.review })
    // A changed copy preference changes what the server suggests.
    invalidate.mockClear()
    source.send({ ...state([], 1), copy_preference: 'size' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.review })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.libraryAll })
    stop()
  })
})
