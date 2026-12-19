import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { Pipeline, State } from '@/api/models'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { ClearFinishedButton } from './clear-finished'

const PIPELINE: Pipeline = {
  state: 'idle',
  detail: '',
  paused: false,
  batch_total: 0,
  batch_done: 0,
  waiting: [],
  recent: [],
  next_poll: null,
  settings: {},
  merges: [],
  current: null,
}

const state = (over: Partial<State> = {}): State => ({
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: PIPELINE,
  review_count: 0,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
  ...over,
})

async function apply(queryClient: Parameters<typeof applyState>[0], next: State) {
  await act(async () => {
    applyState(queryClient, next)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  resetPosted()
  stubApi({ 'POST /api/clear': record('clear', () => json(200, { downloads: 2, results: 2, merges: 1 })) })
})
afterEach(() => vi.unstubAllGlobals())

describe('the sidebar Clear button', () => {
  it('is disabled when nothing is finished', async () => {
    const { queryClient } = renderWithClient(<ClearFinishedButton />)
    await apply(queryClient, state({ downloads: [{ id: 1, status: 'failed' }] as State['downloads'] }))
    expect(screen.getByRole('button', { name: 'Nothing to clear' })).toBeDisabled()
  })

  it('confirms with the counts, keeps failures out of them, then clears', async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithClient(<ClearFinishedButton />)
    const pipeline: Pipeline = {
      ...PIPELINE,
      recent: [
        { file: 'a.mp4', status: 'sorted' },
        { file: 'b.mp4', status: 'failed' },
        { file: 'c.mp4', status: 'skipped' },
      ] as Pipeline['recent'],
      merges: [
        { id: 1, state: 'done' },
        { id: 2, state: 'failed' },
        { id: 3, state: 'running' },
      ] as Pipeline['merges'],
    }
    const downloads = [
      { id: 1, status: 'imported' },
      { id: 2, status: 'cancelled' },
      { id: 3, status: 'failed' },
    ] as State['downloads']
    await apply(queryClient, state({ downloads, pipeline }))

    await user.click(screen.getByRole('button', { name: 'Clear all finished' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Clear all finished?' })
    expect(dialog).toHaveTextContent('Clear 2 downloads, 2 encoding results and 1 merge? Failed items are kept.')
    expect(posted.clear).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await vi.waitFor(() => expect(posted.clear).toHaveLength(1))
  })

  it('counts downloads only in download-only mode', async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithClient(<ClearFinishedButton />)
    await apply(
      queryClient,
      state({
        mode: 'download-only',
        pipeline: null,
        downloads: [{ id: 1, status: 'imported' }] as State['downloads'],
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Clear all finished' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Clear 1 download? Failed items are kept.')
  })
})
