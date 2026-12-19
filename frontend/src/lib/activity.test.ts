import { describe, expect, it } from 'vitest'
import type { Overall, Pipeline, State } from '@/api/models'
import { batchPercent, downloadActivity, encodingActivity, tabTitle } from './activity'

const IDLE: Overall = { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 }

const pipeline = (over: Partial<Pipeline> = {}): Pipeline => ({
  state: 'idle',
  detail: '',
  paused: false,
  batch_total: 0,
  batch_done: 0,
  current: null,
  waiting: [],
  recent: [],
  next_poll: null,
  settings: {},
  merges: [],
  ...over,
})

const encoding = (over: Partial<Pipeline> = {}): Pipeline =>
  pipeline({
    state: 'encoding',
    batch_total: 4,
    batch_done: 1,
    current: { file: 'a.mp4', step: 'encoding', preset: 'p', encoder: 'e', percent: 50, eta: 725, started: 0 },
    ...over,
  })

const state = (overall: Partial<Overall> = {}, p: Pipeline | null = pipeline()): State => ({
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { ...IDLE, ...overall },
  pipeline: p,
  review_count: 0,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
})

describe('downloadActivity', () => {
  it('says nothing while idle, even with finished downloads in the list', () => {
    expect(downloadActivity(state({ total: 3, done: 3, percent: 100 }))).toBeNull()
  })

  it('counts what downloads and waits, with the speed and the overall percent', () => {
    expect(downloadActivity(state({ total: 4, running: 2, queued: 1, percent: 41.6, speed: 3_100_000 }))).toEqual({
      percent: 42,
      line: '2 downloading · 1 queued · 3.1 MB/s',
      hint: '',
    })
  })

  it('points out rows to name and failures, with no bar when nothing downloads', () => {
    expect(downloadActivity(state({ naming: 1, failed: 2 }))).toEqual({
      percent: null,
      line: '',
      hint: '1 to name · 2 failed',
    })
  })
})

describe('encodingActivity', () => {
  it('is null in download-only mode and while just watching', () => {
    expect(encodingActivity(state({}, null))).toBeNull()
    expect(encodingActivity(state())).toBeNull()
  })

  it('gives the batch percent, which file and the time left', () => {
    expect(encodingActivity(state({}, encoding()))).toEqual({
      percent: 38,
      line: 'file 2 of 4 · 12m 05s left',
      problem: false,
    })
  })

  it('says when it will pause after the file, or is checking one', () => {
    expect(encodingActivity(state({}, encoding({ paused: true })))?.line).toBe(
      'file 2 of 4 · 12m 05s left · pausing after this file',
    )
    const checking = encoding({ batch_total: 1, batch_done: 0 })
    checking.current = { ...checking.current!, step: 'checking', percent: 0, eta: null }
    expect(encodingActivity(state({}, checking))?.line).toBe('1 file · checking')
  })

  it.each([
    ['paused', true, 'paused', false],
    ['outside_hours', false, 'outside hours', false],
    ['disk_missing', false, 'disk missing', true],
  ])('names a %s pipeline', (s, paused, line, problem) => {
    expect(encodingActivity(state({}, pipeline({ state: s, paused })))).toEqual({ percent: null, line, problem })
  })
})

describe('batchPercent and the tab title', () => {
  it('counts finished files and the current one', () => {
    expect(batchPercent(encoding())).toBe(37.5)
    expect(batchPercent(pipeline())).toBeNull()
  })

  it('shows the downloads first, then the encode', () => {
    expect(tabTitle(state())).toBe('lib')
    expect(tabTitle(state({}, encoding()))).toBe('lib · encoding 38%')
    expect(tabTitle(state({ running: 1, percent: 12.4 }, encoding()))).toBe('lib · 12%')
  })

  it('names the library, or clipvault in download-only mode', () => {
    expect(tabTitle({ ...state(), library_name: 'Movies' })).toBe('Movies')
    expect(tabTitle({ ...state(), mode: 'download-only' })).toBe('clipvault')
  })
})
