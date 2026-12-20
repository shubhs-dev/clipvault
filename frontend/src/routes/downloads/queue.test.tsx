import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useSearch,
} from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { endpoints } from '@/api/endpoints'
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
  const route = createRoute({
    getParentRoute: () => root,
    path: '/downloads',
    component: () => <Page onName={onName} onReAdd={onReAdd} />,
  })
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
  id,
  url: `https://devtube.example/${id}`,
  name: `Clip ${id}`,
  page_title: '',
  status,
  error: '',
  file: '',
  library_path: '',
  added_at: '',
  fetching: false,
  percent,
  speed: '1MiB/s',
  eta: '00:10',
})

const state = (downloads: DownloadRow[], autoRetry = false): State => ({
  version: 1,
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads,
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null,
  review_count: 0,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
  auto_retry: { on: autoRetry, max_retries: 5, delay: 30 },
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

  it('pauses a running download and resumes a paused one, which stays in the In progress tab', async () => {
    const pause = vi.spyOn(endpoints.downloads, 'pause').mockResolvedValue({ ok: true })
    const resume = vi.spyOn(endpoints.downloads, 'resume').mockResolvedValue({ ok: true })
    const user = userEvent.setup()
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'downloading', 10), row(2, 'queued')])))
    await renderQueue(qc)
    await user.click(within(screen.getByTestId('download-1')).getByRole('button', { name: 'Pause' }))
    expect(pause).toHaveBeenCalledWith(1)
    await update(qc, state([{ ...row(1, 'downloading', 10), pausing: true }, row(2, 'queued')]))
    expect(within(screen.getByTestId('download-1')).getByText('pausing')).toBeInTheDocument()
    await update(qc, state([row(1, 'paused', 10), row(2, 'queued')]))
    const paused = screen.getByTestId('download-1')
    expect(within(paused).getByText('paused')).toBeInTheDocument()
    // Still in the queue: it can be cancelled, not removed.
    expect(within(paused).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    await user.click(within(paused).getByRole('button', { name: 'Resume' }))
    expect(resume).toHaveBeenCalledWith(1)
    pause.mockRestore()
    resume.mockRestore()
  })

  it('pauses all, and resumes all once any is paused', async () => {
    const pauseAll = vi.spyOn(endpoints.downloads, 'pauseAll').mockResolvedValue({ count: 2 })
    const resumeAll = vi.spyOn(endpoints.downloads, 'resumeAll').mockResolvedValue({ count: 2 })
    const user = userEvent.setup()
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'downloading'), row(2, 'queued')])))
    await renderQueue(qc)
    expect(screen.queryByRole('button', { name: 'Resume all' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pause all' }))
    expect(pauseAll).toHaveBeenCalledOnce()
    await update(qc, state([row(1, 'paused'), row(2, 'paused')]))
    expect(screen.queryByRole('button', { name: 'Pause all' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Resume all' }))
    expect(resumeAll).toHaveBeenCalledOnce()
    pauseAll.mockRestore()
    resumeAll.mockRestore()
  })

  it("sets one site's count beside its downloads", async () => {
    const setSiteMax = vi.spyOn(endpoints, 'setSiteMax').mockResolvedValue({ site_max: 3, site_maxes: {} })
    const user = userEvent.setup()
    const qc = createQueryClient()
    const base = state([{ ...row(1, 'downloading'), site: 'devtube.example' }])
    act(() =>
      applyState(qc, {
        ...base,
        pace: { ...base.pace, site_max: 3, site_maxes: { 'devtube.example': 2 }, sites: [] },
      }),
    )
    await renderQueue(qc)
    const select = screen.getByRole('combobox', { name: 'At once from devtube.example' })
    expect(select).toHaveTextContent('2 at once')
    await user.click(select)
    await user.click(await screen.findByRole('option', { name: '3 at once (default)' }))
    expect(setSiteMax.mock.calls[0]?.[0]).toEqual({ site: 'devtube.example', max: null })
    setSiteMax.mockRestore()
  })

  it('badges a waiting download with its encode on this Mac while the disk is away', async () => {
    const qc = createQueryClient()
    const waiting = (id: number, encode: DownloadRow['encode'], note = ''): DownloadRow => ({
      ...row(id, 'downloaded'),
      file: `/Users/me/Downloads/Lib/Clip ${id}.mp4`,
      encode,
      encode_note: note,
    })
    const away = {
      ...state([
        waiting(1, ''),
        waiting(2, 'encoding'),
        waiting(3, 'encoded', '1.2 GB → 300 MB'),
        waiting(4, 'skipped', 'likely a downgrade of Lakes/Clip 4 [1080p].mp4'),
        waiting(5, 'failed', "HandBrake failed: it's encoded once it's moved in"),
        // Held in the library root by a name clash: never encoded on the Mac.
        { ...row(6, 'downloaded'), file: '/Volumes/Lib/_incoming/6/Clip 6.mp4' },
      ]),
      library_disk: 'missing' as const,
      download_folder: '/Users/me/Downloads/Lib',
    }
    act(() => applyState(qc, away))
    await renderQueue(qc, { tab: 'waiting' })
    const badge = (id: number, text: string) => within(screen.getByTestId(`download-${id}`)).getByText(text)
    expect(badge(1, 'waiting to encode')).toBeInTheDocument()
    expect(badge(2, 'encoding')).toBeInTheDocument()
    expect(badge(3, 'encoded')).toBeInTheDocument()
    expect(badge(3, '1.2 GB → 300 MB')).toBeInTheDocument()
    expect(badge(4, 'likely a downgrade')).toBeInTheDocument()
    expect(badge(5, 'encode failed')).toBeInTheDocument()
    expect(within(screen.getByTestId('download-6')).queryByText('waiting to encode')).not.toBeInTheDocument()

    // Remove waits for an encode under way.
    await userEvent
      .setup()
      .click(within(screen.getByTestId('download-2')).getByRole('button', { name: 'More actions' }))
    expect(await screen.findByRole('menuitem', { name: 'Remove' })).toHaveAttribute('aria-disabled', 'true')

    // With the disk back, one not yet encoded says nothing: the pipeline encodes it once it's in.
    await update(qc, { ...away, library_disk: 'present' })
    expect(within(screen.getByTestId('download-1')).queryByText('waiting to encode')).not.toBeInTheDocument()
    expect(badge(3, 'encoded')).toBeInTheDocument()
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
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['Retry', 'Edit and re-add', 'Remove'])
    await userEvent.setup().click(within(menu).getByRole('menuitem', { name: 'Edit and re-add' }))
    expect(onReAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }))
  })

  it('offers Retry all in the Failed tab, one call for every row', async () => {
    const retryFailed = vi.spyOn(endpoints.downloads, 'retryFailed').mockResolvedValue({ retried: 2 })
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'failed'), row(2, 'failed'), row(3, 'downloading')])))
    await renderQueue(qc, { tab: 'failed' })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry all' }))
    expect(retryFailed).toHaveBeenCalledTimes(1)
    await update(qc, state([row(3, 'downloading')]))
    expect(screen.queryByRole('button', { name: 'Retry all' })).not.toBeInTheDocument()
    retryFailed.mockRestore()
  })

  it('has the Auto retry switch beside the speed limit, on every tab, showing what the server holds', async () => {
    const setAutoRetry = vi.spyOn(endpoints.downloads, 'setAutoRetry').mockResolvedValue({ on: true, failed: 0 })
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'downloading')])))
    await renderQueue(qc)
    const toggle = screen.getByRole('switch', { name: 'Auto retry' })
    expect(toggle).not.toBeChecked()
    await userEvent.setup().click(toggle)
    expect(setAutoRetry.mock.calls[0]?.[0]).toBe(true)
    await update(qc, state([row(1, 'downloading')], true))
    expect(screen.getByRole('switch', { name: 'Auto retry' })).toBeChecked()
    await userEvent.setup().click(screen.getByRole('tab', { name: /Failed/ }))
    expect(screen.getByRole('switch', { name: 'Auto retry' })).toBeInTheDocument()
    setAutoRetry.mockRestore()
  })

  it('marks a download on an automatic retry, and lists one waiting for it last', async () => {
    const qc = createQueryClient()
    const waiting = { ...row(1, 'queued'), retries: 2, retry_waiting: true, error: 'ERROR: timed out' }
    const again = { ...row(2, 'downloading', 30), retries: 1 }
    act(() => applyState(qc, state([waiting, again, row(3, 'queued')], true)))
    await renderQueue(qc)
    const items = within(screen.getByRole('list', { name: /In progress$/ })).getAllByRole('listitem')
    expect(items.map((i) => i.dataset.testid)).toEqual(['download-2', 'download-3', 'download-1'])
    const first = screen.getByTestId('download-1')
    expect(within(first).getByText('retry 2 of 5')).toBeInTheDocument()
    expect(within(first).getByText('waiting to retry')).toBeInTheDocument()
    expect(within(first).getByText('ERROR: timed out')).toBeInTheDocument()
    expect(within(first).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(within(screen.getByTestId('download-2')).getByText('retry 1 of 5')).toBeInTheDocument()
    expect(within(screen.getByTestId('download-3')).queryByText(/retry/)).not.toBeInTheDocument()
  })

  it('lists queued downloads in their place in line, and moves one from its menus', async () => {
    const move = vi.spyOn(endpoints.downloads, 'move').mockResolvedValue({ ok: true })
    const qc = createQueryClient()
    const queued = (id: number, position: number) => ({ ...row(id, 'queued'), position })
    act(() => applyState(qc, state([row(1, 'downloading', 10), queued(2, 9), queued(3, 4), queued(4, 6)])))
    await renderQueue(qc)
    const items = within(screen.getByRole('list', { name: /In progress$/ })).getAllByRole('listitem')
    expect(items.map((i) => i.dataset.testid)).toEqual(['download-1', 'download-3', 'download-4', 'download-2'])
    expect(within(screen.getByTestId('download-1')).queryByRole('button', { name: 'More actions' })).toBeNull()

    const user = userEvent.setup()
    await user.click(within(screen.getByTestId('download-3')).getByRole('button', { name: 'More actions' }))
    const menu = await screen.findByRole('menu')
    const enabled = within(menu)
      .getAllByRole('menuitem')
      .filter((m) => !m.hasAttribute('data-disabled'))
    expect(enabled.map((m) => m.textContent)).toEqual(['Move down', 'Move to bottom']) // first in line
    await user.click(within(menu).getByRole('menuitem', { name: 'Move to bottom' }))
    expect(move).toHaveBeenCalledWith(3, 'bottom')

    await user.pointer({ keys: '[MouseRight]', target: screen.getByTestId('download-2') })
    await user.click(await screen.findByRole('menuitem', { name: 'Move to top' }))
    expect(move).toHaveBeenCalledWith(2, 'top')
  })

  it("groups In progress by site, with each site's counts and speed, and moves within a site", async () => {
    const qc = createQueryClient()
    const at = (id: number, site: string, status: DownloadRow['status'], position = 0) => ({
      ...row(id, status),
      url: `https://${site}/${id}`,
      site,
      position,
    })
    const base = state([
      at(1, 'fast.example', 'downloading'),
      at(2, 'slow.example', 'downloading'),
      at(3, 'fast.example', 'queued', 3),
      at(4, 'fast.example', 'queued', 4),
      at(5, 'slow.example', 'queued', 5),
    ])
    const pace: State['pace'] = {
      ...base.pace,
      sites: [
        { site: 'fast.example', running: 1, waiting: 2, speed: 4_100_000, class: 'line', max: 3 },
        { site: 'slow.example', running: 1, waiting: 1, speed: 100_000, class: 'site', max: 3 },
      ],
    }
    act(() => applyState(qc, { ...base, pace }))
    await renderQueue(qc)
    const fast = screen.getByRole('list', { name: 'fast.example: In progress' })
    const slow = screen.getByRole('list', { name: 'slow.example: In progress' })
    expect(
      within(fast)
        .getAllByRole('listitem')
        .map((i) => i.dataset.testid),
    ).toEqual(['download-1', 'download-3', 'download-4'])
    expect(
      within(slow)
        .getAllByRole('listitem')
        .map((i) => i.dataset.testid),
    ).toEqual(['download-2', 'download-5'])
    expect(screen.getByText('fast.example · 1 running · 2 waiting · 4.1 MB/s each')).toBeInTheDocument()
    expect(screen.getByText('held back by the site')).toBeInTheDocument()
    // The only waiting download of its site has nowhere to move.
    expect(within(screen.getByTestId('download-5')).queryByRole('button', { name: 'More actions' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: "Hide fast.example's downloads" }))
    expect(screen.queryByRole('list', { name: 'fast.example: In progress' })).not.toBeInTheDocument()
  })
})
