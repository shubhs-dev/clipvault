import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectEvents, type EventSourceLike } from './events'
import { keys } from './keys'
import type { AppState, Download } from './types'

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
  send(state: AppState) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(state) }))
  }
}

const row = (id: number, percent: number): Download => ({
  id, url: `https://example.com/${id}`, name: `Clip ${id}`, page_title: '', status: 'downloading',
  error: '', file: '', library_path: '', added_at: 0, fetching: false, percent, speed: '', eta: '',
})

const state = (downloads: Download[], review = 0): AppState => ({
  version: 1, mode: 'library', library: '/lib', library_name: 'lib', target: '/lib',
  downloads,
  overall: { total: downloads.length, done: 0, running: downloads.length, queued: 0, failed: 0,
    naming: 0, percent: 0, speed: 0 },
  pipeline: null, review_count: review, index: null,
})

beforeEach(() => {
  FakeSource.all = []
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('connectEvents', () => {
  it('writes each update into the cache, changing only the rows that changed', () => {
    const qc = new QueryClient()
    const stop = connectEvents(qc, { createSource: (u) => new FakeSource(u) })
    const source = FakeSource.all[0]!
    expect(source.url).toBe('/api/events')

    source.send(state([row(1, 10), row(2, 50)], 3))
    const second = qc.getQueryData<Download>(keys.download(2))
    expect(qc.getQueryData(keys.downloadIds)).toEqual([1, 2])
    expect(qc.getQueryData(keys.reviewCount)).toBe(3)

    source.send(state([row(1, 20), row(2, 50)], 3))
    expect(qc.getQueryData<Download>(keys.download(1))?.percent).toBe(20)
    expect(qc.getQueryData<Download>(keys.download(2))).toBe(second) // same object: no re-render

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
})
