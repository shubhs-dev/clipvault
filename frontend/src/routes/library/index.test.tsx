import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InProgress, Video } from '@/api/models'
import { LIBRARY_MEMORY_KEY, useLibraryLinkSearch } from '@/lib/library-memory'
import { createQueryClient } from '@/lib/query-client'
import { libraryVideo, page } from '@/test/fixtures'
import { json, posted, record, resetPosted, stubApi } from '@/test/render'
import { Shell } from '@/test/shell'
import { LibraryPage } from '.'
import { LAYOUT_KEY, resetLayoutCache } from './layout'
import { parseSearch } from './search'

/** The page at `url`, under a route with the app's id (`/_app/library`), as the router has it. */
async function renderPage(url = '/library') {
  const queryClient = createQueryClient()
  queryClient.setDefaultOptions({ queries: { retry: false } })
  const root = createRootRoute({ component: Outlet })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: Outlet })
  const library = createRoute({
    getParentRoute: () => app,
    path: '/library',
    validateSearch: parseSearch,
    component: () => (
      <Shell>
        <LibraryPage />
      </Shell>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([library])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('tablist')
  return router
}

const videos: Video[] = [
  libraryVideo(1, { people: ['Alice', 'Bob'] }),
  libraryVideo(2, { title: 'Clip 2', resolution: '720p', height: 720 }),
  libraryVideo(3),
]

let answer: Video[]
let onTheWay: InProgress[]
let trashAnswer: () => Response
beforeEach(() => {
  resetPosted()
  localStorage.clear()
  sessionStorage.clear()
  resetLayoutCache()
  answer = videos
  onTheWay = []
  trashAnswer = () =>
    json(200, {
      results: [
        { id: 1, path: videos[0]!.path, ok: true, error: '' },
        { id: 3, path: videos[2]!.path, ok: true, error: '' },
      ],
    })
  stubApi({
    'GET /api/library': () => json(200, page(answer)),
    'GET /api/library/in-progress': () => json(200, { items: onTheWay }),
    'POST /api/library/trash-many': record('trashMany', () => trashAnswer()),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the Library page', () => {
  it('keeps the videos on their way in behind a header button, in every view and filter', async () => {
    onTheWay = [
      { name: 'Erin - Day 9 - Peaks', stage: 'encoding', percent: 40, download_id: null },
      { name: 'Erin - Day 10 - Peaks', stage: 'queued', percent: null, download_id: 7 },
    ]
    await renderPage('/library?person=Erin')
    // The videos start at the top: no list above them.
    await screen.findByRole('button', { name: /Clip 1/ })
    expect(screen.queryByRole('list', { name: /On the way in/ })).not.toBeInTheDocument()
    const button = await screen.findByRole('button', { name: '2 on the way in, 20% overall' })
    await userEvent.click(button)
    const dialog = await screen.findByRole('dialog', { name: 'On the way in' })
    const rows = within(dialog).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Erin - Day 9 - Peaks')
    expect(rows[0]).toHaveTextContent('encoding')
    expect(within(rows[0]!).getByRole('progressbar')).toBeInTheDocument()
    expect(rows[1]).toHaveTextContent('Erin - Day 10 - Peaks')
    expect(rows[1]).toHaveTextContent('in the download queue')
    expect(within(rows[1]!).queryByRole('progressbar')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('shows no on-the-way button when nothing is coming', async () => {
    await renderPage()
    await screen.findByRole('button', { name: /Clip 1/ })
    expect(screen.queryByRole('button', { name: /on the way in/ })).not.toBeInTheDocument()
  })

  it('shows its views as tabs, with no In review view, and keeps the tab in ?view=', async () => {
    const router = await renderPage()
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent)
    expect(tabs).toEqual(['All', 'Duplicates', 'Badly named', 'Parts'])
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('tab', { name: 'Badly named' }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ view: 'unnamed' }))
  })

  it("sets a filter from a card's person, collection or resolution without opening the video", async () => {
    const router = await renderPage()
    const card = (await screen.findByRole('button', { name: /Clip 1/ })).closest('li')!
    await userEvent.click(within(card).getByRole('button', { name: 'Bob' }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ person: 'Bob' }))
    expect(router.state.location.search).not.toHaveProperty('video')

    const second = screen.getByRole('button', { name: /Clip 2/ }).closest('li')!
    await userEvent.click(within(second).getByRole('button', { name: '720p' }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ person: 'Bob', resolution: '720p' }))
    await userEvent.click(within(second).getByRole('button', { name: 'Lakes' }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ collection: 'Lakes' }))
    expect(router.state.location.search).not.toHaveProperty('video')

    // The card itself still opens the video.
    await userEvent.click(within(second).getByRole('button', { name: /Clip 2/ }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ video: 2 }))
  })

  it('moves the selected videos to the Trash after a confirm that lists them', async () => {
    await renderPage()
    await screen.findByRole('button', { name: /Clip 1/ })
    await userEvent.click(screen.getByRole('checkbox', { name: `Select ${videos[0]!.filename}` }))
    await userEvent.click(screen.getByRole('checkbox', { name: `Select ${videos[2]!.filename}` }))
    const bar = screen.getByRole('region', { name: 'Selection' })
    expect(within(bar).getByText('2 selected')).toBeInTheDocument()

    await userEvent.click(within(bar).getByRole('button', { name: 'Move selected to Trash…' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Move 2 videos to the Trash?' })
    const list = within(dialog).getByRole('list', { name: 'Videos to trash' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([videos[0]!.filename, videos[2]!.filename])
    expect(posted.trashMany).toBeUndefined() // nothing sent before the confirm

    await userEvent.click(within(dialog).getByRole('button', { name: 'Move to Trash' }))
    await vi.waitFor(() => expect(posted.trashMany).toEqual([{ ids: [1, 3] }]))
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument())
  })

  it('keeps selected what could not go, and says why', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    trashAnswer = () =>
      json(200, {
        results: [
          { id: 1, path: videos[0]!.path, ok: true, error: '' },
          { id: 3, path: videos[2]!.path, ok: false, error: 'the pipeline is working on that file right now' },
        ],
      })
    await renderPage()
    await screen.findByRole('button', { name: /Clip 1/ })
    await userEvent.click(screen.getByRole('checkbox', { name: `Select ${videos[0]!.filename}` }))
    await userEvent.click(screen.getByRole('checkbox', { name: `Select ${videos[2]!.filename}` }))
    await userEvent.click(screen.getByRole('button', { name: 'Move selected to Trash…' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Move to Trash' }))
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/1 stayed: .*working on that file/)),
    )
    expect(within(screen.getByRole('region', { name: 'Selection' })).getByText('1 selected')).toBeInTheDocument()
  })

  it('offers Clear filters when nothing matches them', async () => {
    answer = []
    const router = await renderPage('/library?person=Bob&sort=size')
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await vi.waitFor(() => expect(router.state.location.search).not.toHaveProperty('person'))
    expect(router.state.location.search).toMatchObject({ sort: 'size' })
  })

  it('remembers the layout in this browser, and the list sorts by its headers', async () => {
    let router = await renderPage()
    expect(await screen.findByRole('list', { name: 'Videos' })).toBeInTheDocument() // medium grid
    await userEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('list')
    const table = await screen.findByRole('table', { name: 'Videos' })
    expect(within(table).getAllByRole('row')).toHaveLength(4)
    expect(within(table).getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'ascending')

    await userEvent.click(within(table).getByRole('button', { name: 'Size' }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ sort: 'size' }))
    // The sorted column again flips the direction the server reported.
    await userEvent.click(within(table).getByRole('button', { name: /^Name/ }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ sort: 'name', order: 'desc' }))

    // A row's facet filters; the row itself opens the video.
    const row = within(table).getAllByRole('row')[2]!
    await userEvent.click(within(row).getByRole('button', { name: '720p' }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ resolution: '720p' }))
    expect(router.state.location.search).not.toHaveProperty('video')
    await userEvent.click(within(row).getByRole('button', { name: 'Clip 2' }))
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ video: 2 }))

    // Still a list after a reload (a fresh page), and not in the URL.
    cleanup()
    resetLayoutCache()
    router = await renderPage()
    expect(await screen.findByRole('table', { name: 'Videos' })).toBeInTheDocument()
    expect(router.state.location.search).not.toHaveProperty('layout')
  })
})

function NavLinks() {
  const search = useLibraryLinkSearch()
  const unnamed = useLibraryLinkSearch('unnamed')
  return (
    <nav>
      <Link to="/library" search={search}>
        Library nav
      </Link>
      <Link to="/library" search={unnamed}>
        Library unnamed
      </Link>
      <Link to="/review">Elsewhere nav</Link>
    </nav>
  )
}

describe('remembering the Library while away', () => {
  async function renderApp(url: string) {
    const queryClient = createQueryClient()
    queryClient.setDefaultOptions({ queries: { retry: false } })
    const root = createRootRoute({
      component: () => (
        <>
          <NavLinks />
          <Outlet />
        </>
      ),
    })
    const app = createRoute({ getParentRoute: () => root, id: '_app', component: Outlet })
    const library = createRoute({
      getParentRoute: () => app,
      path: '/library',
      validateSearch: parseSearch,
      component: () => (
        <Shell>
          <LibraryPage />
        </Shell>
      ),
    })
    const elsewhere = createRoute({ getParentRoute: () => app, path: '/review', component: () => <p>Elsewhere</p> })
    const router = createRouter({
      routeTree: root.addChildren([app.addChildren([library, elsewhere])]),
      history: createMemoryHistory({ initialEntries: [url] }),
    })
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
    await screen.findByRole('tablist')
    return router
  }

  it('brings back the view, sort and filters, but not the open video', async () => {
    const router = await renderApp('/library?view=unnamed&person=Bob&sort=size&order=desc')
    await router.navigate({ to: '/library', search: (prev) => ({ ...prev, video: 2 }) })
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ video: 2 }))
    await router.navigate({ to: '/review' })
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Library nav' }))
    await screen.findByRole('tablist')
    expect(router.state.location.search).toEqual({ view: 'unnamed', person: 'Bob', sort: 'size', order: 'desc' })
  })

  it('keeps the filters when a tab link switches the view', async () => {
    const router = await renderApp('/library?person=Bob&sort=size')
    await userEvent.click(screen.getByRole('link', { name: 'Library unnamed' }))
    await vi.waitFor(() =>
      expect(router.state.location.search).toEqual({ view: 'unnamed', person: 'Bob', sort: 'size' }),
    )
  })

  it('remembers cleared filters as cleared', async () => {
    answer = []
    const router = await renderApp('/library?person=Bob&sort=size')
    await userEvent.click(await screen.findByRole('button', { name: 'Clear filters' }))
    await vi.waitFor(() => expect(router.state.location.search).not.toHaveProperty('person'))
    await userEvent.click(screen.getByRole('link', { name: 'Elsewhere nav' }))
    await screen.findByText('Elsewhere')
    await userEvent.click(screen.getByRole('link', { name: 'Library nav' }))
    await screen.findByRole('tablist')
    expect(router.state.location.search).toEqual({ sort: 'size' })
    expect(JSON.parse(sessionStorage.getItem(LIBRARY_MEMORY_KEY)!)).not.toHaveProperty('person')
  })
})
