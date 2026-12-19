import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Search } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { EmptyState } from '@/components/empty-state'
import { PageTabs } from '@/components/page-tabs'
import { TabsContent } from '@/components/ui/tabs'
import { createQueryClient } from '@/lib/query-client'
import { DOWNLOAD_TABS, tabSearch, type DownloadTab } from '@/lib/tabs'

function renderTabs(url: string) {
  const root = createRootRoute({ component: Outlet })
  const page = createRoute({
    getParentRoute: () => root,
    path: '/downloads',
    validateSearch: tabSearch(DOWNLOAD_TABS),
    component: function Page() {
      const { tab } = page.useSearch()
      const tabs: { value: DownloadTab; label: string; count?: number; hidden?: boolean }[] = [
        { value: 'naming', label: 'Needs a name', count: 0, hidden: true },
        { value: 'active', label: 'In progress', count: 2 },
        { value: 'failed', label: 'Failed', count: 1 },
      ]
      return (
        <PageTabs tabs={tabs} value={tab}>
          <TabsContent value="active">running rows</TabsContent>
          <TabsContent value="failed">
            <EmptyState icon={Search} title="Nothing failed" description="Failed downloads show here." />
          </TabsContent>
        </PageTabs>
      )
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

describe('PageTabs', () => {
  it('opens the first shown tab without ?tab=, and leaves hidden tabs out', async () => {
    renderTabs('/downloads')
    expect(await screen.findByRole('tab', { name: /In progress\s*2/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('tab', { name: /Needs a name/ })).not.toBeInTheDocument()
    expect(screen.getByText('running rows')).toBeInTheDocument()
  })

  it('opens the tab the URL names, and puts a picked tab in the URL', async () => {
    const user = userEvent.setup()
    const router = renderTabs('/downloads?tab=failed&keep=1')
    expect(await screen.findByRole('tab', { name: /Failed\s*1/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Nothing failed')).toBeInTheDocument()
    expect(screen.getByText('Failed downloads show here.')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /In progress\s*2/ }))
    expect(await screen.findByText('running rows')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ tab: 'active', keep: 1 }) // the page's other params stay
  })
})
