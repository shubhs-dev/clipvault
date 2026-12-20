import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { Pipeline, RecentFile, State } from '@/api/models'
import { createQueryClient } from '@/lib/query-client'
import { json, posted, record, resetPosted, stubApi } from '@/test/render'
import { Shell } from '@/test/shell'
import { EncodingPage } from '.'
import { savedPercent } from './format'

const result = (i: number): RecentFile => ({
  file: `clip ${i}.mp4`,
  status: 'sorted',
  reason: '',
  path: `A/clip ${i}.mp4`,
  original_size: 2,
  compressed_size: 1,
  at: 1000 + i,
})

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

const state = (p: Pipeline | null): State => ({
  version: 1,
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: p,
  review_count: 0,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
})

/** The page in a memory router at /encoding (with `?tab=` when given), its state applied. */
async function renderPage(s: State, tab?: string) {
  const queryClient = createQueryClient()
  const root = createRootRoute()
  const route = createRoute({
    getParentRoute: () => root,
    path: '/encoding',
    component: () => (
      <Shell>
        <EncodingPage />
      </Shell>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [tab ? `/encoding?tab=${tab}` : '/encoding'] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await act(async () => {
    applyState(queryClient, s)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  await screen.findByRole('heading', { name: /Encoding/ })
}

beforeEach(() => {
  resetPosted()
  stubApi({ 'POST /api/pipeline/clear-recent': record('clear', () => json(200, { ok: true })) })
})
afterEach(() => vi.unstubAllGlobals())

describe('the Encoding page', () => {
  it('says there is no encoder when the server has no pipeline', async () => {
    await renderPage(state(null))
    expect(screen.getByText(/This clipvault isn't running an encoder/)).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  it('lists every waiting file under Up next', async () => {
    const waiting = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4']
    await renderPage(state(pipeline({ waiting })))
    expect(screen.getByText('Up next (5)')).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Up next' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(5)
    for (const f of waiting) expect(within(list).getByText(f)).toBeInTheDocument()
  })

  it('collapses a long Up next, and moves a file from its menu', async () => {
    const user = userEvent.setup()
    stubApi({ 'POST /api/pipeline/move': record('move', () => json(200, { ok: true })) })
    const waiting = Array.from({ length: 12 }, (_, i) => `clip ${i}.mp4`)
    await renderPage(state(pipeline({ waiting })))
    const list = screen.getByRole('list', { name: 'Up next' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(5)
    await user.click(screen.getByRole('button', { name: 'Show all 12' }))
    expect(within(list).getAllByRole('listitem')).toHaveLength(12)
    await user.type(screen.getByRole('searchbox', { name: 'Filter up next' }), 'clip 11')
    const only = within(screen.getByRole('list', { name: 'Up next' })).getByRole('listitem')
    await user.click(within(only).getByRole('button', { name: 'Move clip 11.mp4' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Move to top' }))
    await vi.waitFor(() => expect(posted.move).toEqual([{ file: 'clip 11.mp4', to: 'top' }]))
  })

  it('opens on Now, with the state in the header and Pause in the toolbar', async () => {
    await renderPage(state(pipeline({ waiting: ['a.mp4'] })))
    expect(screen.getByRole('tab', { name: 'Now' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('heading', { name: /Encoding.*idle/ })).toBeInTheDocument()
    expect(screen.getByText('Nothing encoding')).toBeInTheDocument()
    expect(screen.getByText('Up next (1)')).toBeInTheDocument()
    expect(screen.getByText('a.mp4')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('says when it is encoding downloads on this Mac while the disk is away', async () => {
    await renderPage(
      state(
        pipeline({
          state: 'encoding',
          detail: 'away',
          batch_total: 2,
          current: {
            file: 'Clip 1.mkv',
            step: 'encoding',
            preset: 'hw-1080',
            encoder: 'cpu',
            percent: 40,
            eta: 30,
            started: 0,
          },
          waiting: ['Clip 2.mkv'],
          recent: [
            {
              file: 'Clip 0.mkv',
              status: 'encoded',
              reason: '',
              path: '',
              original_size: 100,
              compressed_size: 40,
              at: 1,
            },
          ],
        }),
      ),
    )
    expect(screen.getByRole('heading', { name: /Encoding.*encoding on this Mac/ })).toBeInTheDocument()
    expect(screen.getByText(/downloads waiting in the download folder on this Mac/)).toBeInTheDocument()
    expect(screen.getByText('Clip 1.mkv')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('tab', { name: /Results/ }))
    expect(await screen.findByText('encoded on this Mac')).toBeInTheDocument()
  })

  it('counts merges and results on their tabs, and says when there are no merges', async () => {
    await renderPage(state(pipeline({ recent: [result(1), result(2)] })), 'merges')
    expect(screen.getByRole('tab', { name: /Results\s*2/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Merges\s*0/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('No merges')).toBeInTheDocument()
  })

  it('tabulates every recent result the server keeps, with sizes and savings, and clears them', async () => {
    const user = userEvent.setup()
    const failed: RecentFile = {
      ...result(99),
      status: 'failed',
      reason: 'HandBrake exited 3',
      path: '',
      compressed_size: 0,
    }
    await renderPage(
      state(pipeline({ recent: [...Array.from({ length: 12 }, (_, i) => result(i)), failed] })),
      'results',
    )
    const table = screen.getByRole('table', { name: 'Recent results' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(14) // the header and 13 results
    const [first, last] = [rows[1], rows[13]]
    assert(first && last)
    expect(within(first).getByText('2 B → 1 B')).toBeInTheDocument()
    expect(within(first).getByText('50%')).toBeInTheDocument()
    expect(within(first).getAllByText('A/clip 0.mp4')).toHaveLength(2) // its column, and under the name on phones
    expect(within(last).getByText('HandBrake exited 3')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await vi.waitFor(() => expect(posted.clear).toEqual([{}]))
  })

  it('offers no Clear with nothing to clear', async () => {
    await renderPage(state(pipeline()), 'results')
    expect(screen.getByText('No recent results')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
  })
})

describe('savedPercent', () => {
  it('is how much smaller the encode came out, and empty without both sizes', () => {
    expect(savedPercent(result(0))).toBe('50%')
    expect(savedPercent({ ...result(0), original_size: 100, compressed_size: 120 })).toBe('-20%')
    expect(savedPercent({ ...result(0), compressed_size: 0 })).toBe('')
  })
})
