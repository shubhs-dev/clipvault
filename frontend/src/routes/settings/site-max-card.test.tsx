import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { endpoints } from '@/api/endpoints'
import { applyState } from '@/api/events'
import type { State } from '@/api/models'
import { renderWithClient } from '@/test/render'
import { SiteMaxCard } from './site-max-card'

const state = (siteMaxes: Record<string, number>): State => ({
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null,
  review_count: 0,
  index: null,
  pace: {
    count: 2,
    ceiling: 4,
    mode: 'auto',
    speed: 0,
    limit_mbps: null,
    sites: [],
    site_max: 3,
    site_maxes: siteMaxes,
  },
})

describe('the downloads-per-site settings', () => {
  it('shows the default and the exceptions, and adds and drops one', async () => {
    const set = vi.spyOn(endpoints, 'setSiteMax').mockResolvedValue({ site_max: 3, site_maxes: {} })
    const { queryClient } = renderWithClient(<SiteMaxCard />)
    await act(async () => {
      applyState(queryClient, state({ 'youtube.com': 1 }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByRole('combobox', { name: 'From one site' })).toHaveTextContent('3 at once')
    const list = screen.getByRole('list', { name: 'Exceptions' })
    expect(within(list).getByText('youtube.com · 1 at once')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: "Drop youtube.com's exception" }))
    expect(set).toHaveBeenCalledWith({ site: 'youtube.com', max: null }, expect.anything())

    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText(/Enter a site/)).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Site' }), 'slow.example')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await vi.waitFor(() => expect(set).toHaveBeenCalledWith({ site: 'slow.example', max: 1 }, expect.anything()))
    set.mockRestore()
  })
})
