import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { Pipeline, RecentFile, State } from '@/api/models'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { EncodingPage } from '.'

const result = (i: number): RecentFile => ({
  file: `clip ${i}.mp4`, status: 'sorted', reason: '', path: `A/clip ${i}.mp4`, original_size: 2, compressed_size: 1, at: 1000 + i,
})

const pipeline = (over: Partial<Pipeline> = {}): Pipeline => ({
  state: 'idle', detail: '', paused: false, batch_total: 0, batch_done: 0, current: null, waiting: [],
  recent: [], next_poll: null, settings: {}, merges: [], ...over,
})

const state = (p: Pipeline | null): State => ({
  version: 1, mode: p ? 'library' : 'download-only', library: '/lib', library_name: 'lib', target: '/lib', downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: p, review_count: 0, index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
})

async function renderPage(s: State) {
  const result = renderWithClient(<EncodingPage />)
  await act(async () => {
    applyState(result.queryClient, s)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return result
}

beforeEach(() => {
  resetPosted()
  stubApi({ 'POST /api/pipeline/clear-recent': record('clear', () => json(200, { ok: true })) })
})
afterEach(() => vi.unstubAllGlobals())

describe('the Encoding page', () => {
  it('says there is no encoding in download-only mode', async () => {
    await renderPage(state(null))
    expect(screen.getByText(/Nothing is encoded in download-only mode/)).toBeInTheDocument()
  })

  it('lists every recent result the server keeps, and clears them', async () => {
    const user = userEvent.setup()
    await renderPage(state(pipeline({ recent: Array.from({ length: 12 }, (_, i) => result(i)) })))
    const list = screen.getByRole('list', { name: 'Recent results' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(12)

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await vi.waitFor(() => expect(posted.clear).toEqual([{}]))
  })

  it('offers no Clear with nothing to clear', async () => {
    await renderPage(state(pipeline()))
    expect(screen.getByText('No recent results.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
  })
})
