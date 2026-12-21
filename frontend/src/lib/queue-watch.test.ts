import { describe, expect, it } from 'vitest'
import { describeFinished, watchQueue, type WatchedRow } from './queue-watch'

const rows = (...statuses: WatchedRow['status'][]): WatchedRow[] =>
  statuses.map((status, i) => ({ id: i + 1, status, name: `Video ${i + 1}` }))

describe('the end of the download queue', () => {
  it('is told once, when the last download ends, with everything since the last time', () => {
    const next = watchQueue()
    expect(next(rows('downloading', 'queued'))).toBeNull()
    expect(next(rows('imported', 'downloading'))).toBeNull()
    expect(next(rows('imported', 'downloaded'))).toEqual({ done: ['Video 1', 'Video 2'], failed: 0 })
    expect(next(rows('imported', 'downloaded'))).toBeNull()
    expect(next(rows('imported', 'downloaded', 'queued'))).toBeNull()
    expect(next(rows('imported', 'downloaded', 'failed'))).toEqual({ done: [], failed: 1 })
  })

  it('says nothing about downloads that had finished before the page opened', () => {
    const next = watchQueue()
    expect(next(rows('imported', 'failed'))).toBeNull()
    expect(next(rows('imported', 'failed'))).toBeNull()
  })

  it('counts a video cleared off the list meanwhile, and a retried one by its last result', () => {
    const next = watchQueue()
    next(rows('downloading', 'downloading', 'queued'))
    next(rows('imported', 'failed', 'downloading'))
    const cleared = rows('imported', 'queued', 'downloading').slice(1)
    expect(next(cleared)).toBeNull()
    expect(next(rows('imported', 'imported', 'imported').slice(1))).toEqual({
      done: ['Video 1', 'Video 2', 'Video 3'],
      failed: 0,
    })
  })

  it('is not the last one being paused or cancelled', () => {
    const next = watchQueue()
    next(rows('downloading', 'downloading', 'downloading'))
    expect(next(rows('imported', 'downloading', 'downloading'))).toBeNull()
    expect(next(rows('imported', 'paused', 'cancelled'))).toBeNull()
  })

  it('is described by name, or by numbers when there are several', () => {
    expect(describeFinished({ done: ['A'], failed: 0 })).toEqual({ title: 'Downloads finished', body: 'A' })
    expect(describeFinished({ done: ['A', 'B', 'C', 'D'], failed: 1 })).toEqual({
      title: 'Downloads finished: 4 videos downloaded, 1 failed',
      body: 'A\nB\nC\nand 1 more',
    })
    expect(describeFinished({ done: [], failed: 2 })).toEqual({ title: 'Downloads stopped', body: '2 failed' })
  })
})
