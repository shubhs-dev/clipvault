import { act, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { applyState } from '@/api/events'
import type { Overall, Pipeline, State } from '@/api/models'
import userEvent from '@testing-library/user-event'
import { BottomNav } from '@/components/app-shell'
import { AppSidebar } from '@/components/app-sidebar'
import { renderWithClient, renderWithRouter } from '@/test/render'
import { DownloadsSummary, EncodingSummary, TabTitle } from './nav-activity'

const IDLE: Overall = { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 }

const ENCODING: Pipeline = {
  state: 'encoding',
  detail: '',
  paused: false,
  batch_total: 2,
  batch_done: 0,
  waiting: [],
  recent: [],
  next_poll: null,
  settings: {},
  merges: [],
  current: { file: 'a.mp4', step: 'encoding', preset: 'p', encoder: 'e', percent: 50, eta: 60, started: 0 },
}

const state = (overall: Partial<Overall> = {}, pipeline: Pipeline | null = null, over: Partial<State> = {}): State => ({
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { ...IDLE, ...overall },
  pipeline,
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

function Summaries() {
  return (
    <>
      <TabTitle />
      <DownloadsSummary />
      <EncodingSummary />
    </>
  )
}

afterEach(() => {
  document.title = 'clipvault'
})

describe('the sidebar summaries', () => {
  it('show nothing while idle', async () => {
    const { queryClient } = renderWithClient(<Summaries />)
    await apply(queryClient, state({ total: 2, done: 2, percent: 100 }, { ...ENCODING, state: 'idle', current: null }))
    expect(screen.queryByTestId('downloads-summary')).not.toBeInTheDocument()
    expect(screen.queryByTestId('encoding-summary')).not.toBeInTheDocument()
    expect(document.title).toBe('lib')
  })

  it('show the downloads and the encode while they run, and the tab title follows', async () => {
    const { queryClient } = renderWithClient(<Summaries />)
    await apply(
      queryClient,
      state({ total: 3, running: 2, queued: 1, naming: 1, percent: 30, speed: 2_000_000 }, ENCODING),
    )

    const downloads = screen.getByTestId('downloads-summary')
    expect(downloads).toHaveTextContent('2 downloading · 1 queued · 2.0 MB/s')
    expect(downloads).toHaveTextContent('1 to name')
    expect(within(downloads).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30')
    expect(screen.getByTestId('encoding-summary')).toHaveTextContent('25% · file 1 of 2 · 1m 00s left')
    expect(document.title).toBe('lib · 30%')

    await apply(queryClient, state({ total: 3, done: 3, percent: 100 }, ENCODING))
    expect(screen.queryByTestId('downloads-summary')).not.toBeInTheDocument()
    expect(document.title).toBe('lib · encoding 25%')
  })
})

describe('the sidebar nav', () => {
  const menuLinks = async () =>
    (await screen.findAllByRole('link')).filter((a) => a.dataset.sidebar === 'menu-button').map((a) => a.textContent)

  it('lists Add, then the pages in order and Settings, without Encoding in download-only mode', async () => {
    const { queryClient } = renderWithRouter(<AppSidebar />)
    await apply(queryClient, state())
    expect(await menuLinks()).toEqual(['Add', 'Downloads', 'Encoding', 'Library', 'Review', 'Settings'])

    await apply(queryClient, state({}, null, { mode: 'download-only' }))
    expect(await menuLinks()).toEqual(['Add', 'Downloads', 'Library', 'Review', 'Settings'])
  })

  it("opens a page's tabs as links to ?tab=, with counts, hiding Needs a name while empty", async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithRouter(<AppSidebar />)
    const rows = [
      { id: 1, status: 'failed' },
      { id: 2, status: 'imported' },
      { id: 3, status: 'cancelled' },
    ] as State['downloads']
    await apply(queryClient, state({}, null, { downloads: rows }))

    expect(screen.queryByRole('link', { name: /^Failed/ })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Downloads tabs' }))
    const tabs = within(screen.getByRole('link', { name: /^Failed/ }).closest('ul')!).getAllByRole('link')
    expect(tabs.map((a) => a.textContent)).toEqual(['In progress', 'Failed1', 'Done2'])
    expect(tabs[1]).toHaveAttribute('href', '/downloads?tab=failed')
  })

  it("keeps a page's tabs closed when the page opens; only the chevron opens them", async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithRouter(<AppSidebar />, { at: '/library' })
    await apply(queryClient, state())
    expect(await screen.findByRole('link', { name: 'Library' })).toHaveAttribute('data-active')
    const chevron = screen.getByRole('button', { name: 'Library tabs' })
    expect(chevron).toHaveAttribute('aria-expanded', 'false')
    await user.click(chevron)
    expect(chevron).toHaveAttribute('aria-expanded', 'true')
  })

  it('shows the Review count', async () => {
    const { queryClient } = renderWithRouter(<AppSidebar />)
    await apply(queryClient, state({}, null, { review_count: 3 }))
    expect(await screen.findByRole('link', { name: 'Review' })).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
  })
})

describe('the bottom nav', () => {
  it('lists the pages, without Encoding in download-only mode', async () => {
    const { queryClient } = renderWithRouter(<BottomNav />)
    await apply(queryClient, state({}, null, { mode: 'download-only' }))
    const nav = await screen.findByRole('navigation', { name: 'Pages' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Add', 'Downloads', 'Library', 'Review'])
  })
})
