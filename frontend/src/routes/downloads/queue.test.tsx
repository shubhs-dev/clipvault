import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider, useSearch } from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { DownloadRow, State } from '@/api/models'
import { createQueryClient } from '@/lib/query-client'
import { Queue } from './queue'

/** The Queue in a router, with its tab read from the URL as the page does. */
function Page({ onName, onReAdd }: { onName: () => void; onReAdd: () => void }) {
  const { tab } = useSearch({ strict: false }) as { tab?: string }
  return <Queue tab={tab} onName={onName} onReAdd={onReAdd} />
}

async function renderQueue(
  qc: ReturnType<typeof createQueryClient>,
  { onName = vi.fn(), onReAdd = vi.fn(), tab }: { onName?: () => void; onReAdd?: () => void; tab?: string } = {},
) {
  const root = createRootRoute()
  const route = createRoute({ getParentRoute: () => root, path: '/downloads', component: () => <Page onName={onName} onReAdd={onReAdd} /> })
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [tab ? `/downloads?tab=${tab}` : '/downloads'] }),
  })
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('tablist')
}

/** Opens a row's ⋯ menu and picks an item. */
async function pick(item: HTMLElement, name: string) {
  const user = userEvent.setup()
  await user.click(within(item).getByRole('button', { name: 'More actions' }))
  await user.click(await screen.findByRole('menuitem', { name }))
}

const row = (id: number, status: DownloadRow['status'], percent = 0): DownloadRow => ({
  id, url: `https://devtube.example/${id}`, name: `Clip ${id}`, page_title: '', status, error: '', file: '',
  library_path: '', added_at: '', fetching: false, percent, speed: '1MiB/s', eta: '00:10',
})

const state = (downloads: DownloadRow[]): State => ({
  version: 1, mode: 'library', library: '/lib', library_name: 'lib', target: '/lib', downloads,
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null, review_count: 0, index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
})

/** One event-stream message, and the cache notifications it schedules. */
async function update(qc: ReturnType<typeof createQueryClient>, next: State) {
  await act(async () => {
    applyState(qc, next)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('Queue under live updates', () => {
  it("keeps each row's buttons as the same elements while its progress changes", async () => {
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'downloading', 10), row(2, 'queued')])))
    await renderQueue(qc, { onName: vi.fn(), onReAdd: vi.fn() })
    const first = screen.getByTestId('download-1')
    const cancel = within(first).getByRole('button', { name: 'Cancel' })
    const otherCancel = within(screen.getByTestId('download-2')).getByRole('button', { name: 'Cancel' })

    await update(qc, state([row(1, 'downloading', 55), row(2, 'downloading', 5)]))
    expect(within(first).getByText(/55\.0%/)).toBeInTheDocument()
    expect(screen.getByTestId('download-1')).toBe(first)
    expect(within(first).getByRole('button', { name: 'Cancel' })).toBe(cancel)
    expect(within(screen.getByTestId('download-2')).getByRole('button', { name: 'Cancel' })).toBe(otherCancel)

    // A status change does change the actions.
    await update(qc, state([row(1, 'failed'), row(2, 'downloading', 6)]))
    expect(screen.queryByTestId('download-1')).not.toBeInTheDocument() // now in the Failed tab
    await userEvent.setup().click(screen.getByRole('tab', { name: /Failed/ }))
    const failed = await screen.findByTestId('download-1')
    expect(within(failed).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(within(failed).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('offers Name on a row waiting for one, with its latest data', async () => {
    const qc = createQueryClient()
    const onName = vi.fn()
    act(() => applyState(qc, state([{ ...row(3, 'naming'), page_title: 'Fetched - Title' }])))
    await renderQueue(qc, { onName: onName, onReAdd: vi.fn() })
    expect(await screen.findByText('Fetched - Title')).toBeInTheDocument()
    act(() => screen.getByRole('button', { name: 'Name' }).click())
    expect(onName).toHaveBeenCalledWith(expect.objectContaining({ id: 3, page_title: 'Fetched - Title' }))
  })

  it.each([
    ['failed', 'failed'],
    ['cancelled', 'done'],
  ] as const)('offers Retry, and Edit and re-add in its menu, on a %s row', async (status, tab) => {
    const qc = createQueryClient()
    const onReAdd = vi.fn()
    act(() => applyState(qc, state([row(4, status)])))
    await renderQueue(qc, { onReAdd, tab })
    const item = await screen.findByTestId('download-4')
    expect(within(item).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(within(item).queryByRole('button', { name: 'Edit and re-add' })).not.toBeInTheDocument()
    await pick(item, 'Edit and re-add')
    expect(onReAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 4, status }))
  })

  it('offers no Edit and re-add on a row still downloading', async () => {
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(5, 'downloading')])))
    await renderQueue(qc, { onName: vi.fn(), onReAdd: vi.fn() })
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
  })

  it('opens the first tab with items, preferring Needs a name, and hides empty Needs a name and Waiting', async () => {
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'failed'), row(2, 'downloaded')])))
    await renderQueue(qc)
    expect(screen.queryByRole('tab', { name: /Needs a name/ })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /In progress/ })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: /Waiting/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Move 1 into library' })).toBeInTheDocument()
    await update(qc, state([row(1, 'failed'), row(2, 'naming')]))
    expect(await screen.findByRole('tab', { name: /Needs a name/ })).toBeInTheDocument()
  })

  it('puts Clear finished in the Done tab and shows an empty state for an empty tab', async () => {
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'imported')])))
    await renderQueue(qc)
    expect(screen.getByRole('button', { name: 'Clear finished' })).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('tab', { name: /In progress/ }))
    expect(await screen.findByText('Nothing downloading')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear finished' })).not.toBeInTheDocument()
  })

  it('offers the same actions on a right-click', async () => {
    const qc = createQueryClient()
    const onReAdd = vi.fn()
    act(() => applyState(qc, state([row(4, 'failed')])))
    await renderQueue(qc, { onReAdd, tab: 'failed' })
    const item = await screen.findByTestId('download-4')
    await userEvent.setup().pointer({ keys: '[MouseRight]', target: item })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Retry', 'Edit and re-add', 'Remove'])
    await userEvent.setup().click(within(menu).getByRole('menuitem', { name: 'Edit and re-add' }))
    expect(onReAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }))
  })
})
