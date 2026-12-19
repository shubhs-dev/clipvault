import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { applyState } from '@/api/events'
import type { DownloadRow, State } from '@/api/models'
import { createQueryClient } from '@/lib/query-client'
import { clearHandoff, getHandoff } from '@/routes/add/handoff'
import { Shell } from '@/test/shell'
import { DownloadsPage } from '.'

const row = (id: number, status: DownloadRow['status']): DownloadRow => ({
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
  percent: 0,
  speed: '',
  eta: '',
})

const STATE: State = {
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [row(1, 'naming'), row(2, 'cancelled')],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 1, percent: 0, speed: 0 },
  pipeline: null,
  review_count: 0,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
}

afterEach(() => {
  const handoff = getHandoff()
  if (handoff) clearHandoff(handoff.seq)
})

function renderPage(tab: string) {
  const queryClient = createQueryClient()
  act(() => applyState(queryClient, STATE))
  const root = createRootRoute({ component: Outlet })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/downloads', component: DownloadsPage }),
      createRoute({ getParentRoute: () => root, path: '/add', component: () => <p>add page</p> }),
    ]),
    history: createMemoryHistory({ initialEntries: [`/downloads?tab=${tab}`] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <Shell>
        <RouterProvider router={router} />
      </Shell>
    </QueryClientProvider>,
  )
}

describe('the Downloads page', () => {
  it.each([
    ['Name', 1, 'naming', 'naming'],
    ['Edit and re-add', 2, 'reAdd', 'done'],
  ] as const)('%s opens the row in the add form', async (button, id, kind, tab) => {
    const user = userEvent.setup()
    renderPage(tab)
    const item = await screen.findByTestId(`download-${id}`)
    if (kind === 'reAdd') {
      await user.click(within(item).getByRole('button', { name: 'More actions' }))
      await user.click(await screen.findByRole('menuitem', { name: button }))
    } else await user.click(within(item).getByRole('button', { name: button }))
    expect(await screen.findByText('add page')).toBeInTheDocument()
    expect(getHandoff()).toMatchObject({ kind, row: { id } })
  })
})
