import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { DownloadRow, NameOut, State } from '@/api/models'
import { captureSend, clearSent, getSent } from '@/lib/sent'
import { createQueryClient } from '@/lib/query-client'
import { ADD_TABS, tabSearch } from '@/lib/tabs'
import { json, stubApi, posted, record, resetPosted } from '@/test/render'
import { Shell } from '@/test/shell'
import { AddPage } from '.'
import { clearHandoff, getHandoff, handOff } from './handoff'

const STATE: State = {
  version: 1,
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null,
  review_count: 0,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
}

const NAME: NameOut = {
  segments: [],
  people: [],
  title: '',
  collection: null,
  stem: '',
  problems: [],
  complete: false,
  same_as: [],
  found: [],
  fields: { people: '', title: '', collection: '' },
}

beforeEach(() => {
  resetPosted()
  stubApi({
    'POST /api/name': () => json(200, NAME),
    'POST /api/name/fields': () => json(200, NAME),
    'GET /api/suggest': () => json(200, { suggestions: [] }),
    'GET /api/downloads/seen': () => json(200, { seen: [] }),
    'POST /api/settings/sent-link': record('sentLink', () => json(200, {})),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  const sent = getSent()
  if (sent) clearSent(sent.seq)
  const handoff = getHandoff()
  if (handoff) clearHandoff(handoff.seq)
  window.history.replaceState(null, '', '/')
})

/** What video-helper does: load `#send?…` into the tab. */
function send(url: string, title: string) {
  act(() => {
    window.history.replaceState(null, '', `/add#send?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}`)
    captureSend()
  })
}

/** Render the page and apply one event-stream message (and the cache notifications it
 * schedules). */
async function renderPage(state: State = STATE, path = '/add') {
  const queryClient = createQueryClient()
  queryClient.setDefaultOptions({ queries: { retry: false } })
  const root = createRootRoute()
  const add = createRoute({
    getParentRoute: () => root,
    path: '/add',
    validateSearch: tabSearch(ADD_TABS),
    component: () => (
      <Shell>
        <AddPage />
      </Shell>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([add]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('tablist')
  await act(async () => {
    applyState(queryClient, state)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return { queryClient, router }
}

const row = (id: number, status: DownloadRow['status'], over: Partial<DownloadRow> = {}): DownloadRow => ({
  id,
  url: `https://devtube.example/${id}`,
  name: '',
  page_title: '',
  status,
  error: '',
  file: '',
  library_path: '',
  added_at: '',
  fetching: false,
  percent: 0,
  speed: '',
  eta: '',
  ...over,
})

const link = () => screen.getByLabelText<HTMLInputElement>('Link')
const pageTitle = () => screen.getByLabelText<HTMLInputElement>('Page title')

describe('a link sent from the browser', () => {
  it('fills the form when the page opens with one', async () => {
    send('https://devtube.example/1', 'Erin - Tokyo Alleys')
    await renderPage()
    expect(link().value).toBe('https://devtube.example/1')
    expect(pageTitle().value).toBe('Erin - Tokyo Alleys')
  })

  it('fills an empty form straight away', async () => {
    await renderPage()
    send('https://devtube.example/2', 'Second')
    expect(link().value).toBe('https://devtube.example/2')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('asks before replacing a form that holds something, and can keep it', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.type(link(), 'https://devtube.example/typed')
    send('https://devtube.example/3', 'Third')

    expect(await screen.findByRole('alertdialog')).toHaveTextContent('https://devtube.example/3')
    await user.click(screen.getByRole('button', { name: 'Keep the form' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/typed')
    expect(getSent()).toBeNull()
  })

  it('replaces a sent link not yet added when told to', async () => {
    const user = userEvent.setup()
    await renderPage()
    send('https://devtube.example/4', 'Fourth')
    send('https://devtube.example/5', 'Fifth')

    await user.click(await screen.findByRole('button', { name: 'Replace' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/5')
    expect(pageTitle().value).toBe('Fifth')
  })

  it('remembers Replace when asked to, and replaces without asking from then on', async () => {
    const user = userEvent.setup()
    await renderPage()
    send('https://devtube.example/8', 'Eighth')
    send('https://devtube.example/9', 'Ninth')
    await user.click(await screen.findByRole('checkbox', { name: 'Remember my choice' }))
    await user.click(screen.getByRole('button', { name: 'Replace' }))
    await vi.waitFor(() => expect(posted.sentLink).toEqual([{ choice: 'replace' }]))
    send('https://devtube.example/10', 'Tenth')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/10')
  })

  it("goes by the server's remembered answer", async () => {
    await renderPage({ ...STATE, sent_link: 'replace' })
    send('https://devtube.example/14', 'Fourteenth')
    send('https://devtube.example/15', 'Fifteenth')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/15')
  })

  it('remembers Keep when asked to, and drops later links without asking', async () => {
    const user = userEvent.setup()
    await renderPage()
    send('https://devtube.example/11', 'Eleventh')
    send('https://devtube.example/12', 'Twelfth')
    await user.click(await screen.findByRole('checkbox', { name: 'Remember my choice' }))
    await user.click(screen.getByRole('button', { name: 'Keep the form' }))
    await vi.waitFor(() => expect(posted.sentLink).toEqual([{ choice: 'keep' }]))
    send('https://devtube.example/13', 'Thirteenth')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/11')
    await vi.waitFor(() => expect(getSent()).toBeNull())
  })

  it('is let go when the form is cleared', async () => {
    const user = userEvent.setup()
    await renderPage()
    send('https://devtube.example/6', 'Sixth')
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(link().value).toBe('')
    expect(getSent()).toBeNull()
  })
})

describe('a download handed over from the Downloads page', () => {
  it('starts the form with a row to name, with its latest data', async () => {
    handOff('naming', row(7, 'naming'))
    await renderPage({ ...STATE, downloads: [row(7, 'naming', { page_title: 'Fetched - Title' })] })
    expect(link().value).toBe('https://devtube.example/7')
    expect(pageTitle().value).toBe('Fetched - Title')
  })

  it('starts the form with a failed row to re-add', async () => {
    handOff('reAdd', row(8, 'failed', { name: 'Erin - Tokyo Alleys - City Walks' }))
    await renderPage({ ...STATE, downloads: [row(8, 'failed', { name: 'Erin - Tokyo Alleys - City Walks' })] })
    expect(link().value).toBe('https://devtube.example/8')
    expect(screen.getByText('Re-add a download')).toBeInTheDocument()
  })

  it('ignores a row handed over that has moved on since', async () => {
    handOff('reAdd', row(9, 'failed'))
    await renderPage({ ...STATE, downloads: [row(9, 'downloading')] })
    expect(link().value).toBe('')
  })

  it('asks before a sent link replaces it, and is let go when the form is cleared', async () => {
    const user = userEvent.setup()
    handOff('naming', row(10, 'naming', { page_title: 'Tenth' }))
    await renderPage({ ...STATE, downloads: [row(10, 'naming', { page_title: 'Tenth' })] })
    send('https://devtube.example/11', 'Eleventh')
    await user.click(await screen.findByRole('button', { name: 'Keep the form' }))
    expect(link().value).toBe('https://devtube.example/10')

    await user.click(screen.getByRole('button', { name: 'Stop naming' }))
    expect(link().value).toBe('')
    expect(getHandoff()).toBeNull()
  })
})

describe('the tabs', () => {
  it('opens One link, and Many links pastes several links to name later', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage()
    expect(screen.getByRole('tab', { name: 'One link' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('tab', { name: 'Many links' }))
    await vi.waitFor(() => expect(router.state.location.search).toEqual({ tab: 'many' }))
    expect(await screen.findByLabelText('Links')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fetch titles' })).toBeInTheDocument()
  })

  it('switches to One link when a link arrives while Many links is open', async () => {
    const { router } = await renderPage(STATE, '/add?tab=many')
    expect(screen.getByRole('tab', { name: 'Many links' })).toHaveAttribute('aria-selected', 'true')
    send('https://devtube.example/11', 'Eleventh')
    await vi.waitFor(() => expect(router.state.location.search).toEqual({}))
    await vi.waitFor(() =>
      expect(screen.getByRole('tab', { name: 'One link' })).toHaveAttribute('aria-selected', 'true'),
    )
    expect(link().value).toBe('https://devtube.example/11')
  })
})
