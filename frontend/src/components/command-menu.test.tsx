import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CommandMenuProvider } from '@/components/command-menu'
import { video } from '@/test/fixtures'
import { json, renderWithRouter, stubApi } from '@/test/render'

// cmdk scrolls the highlighted item into view and measures the list; jsdom does neither.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {}
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
afterEach(() => vi.unstubAllGlobals())

const renderMenu = () =>
  renderWithRouter(
    <CommandMenuProvider>
      <p>page</p>
    </CommandMenuProvider>,
  )

describe('the command menu', () => {
  it('opens with Ctrl+K and goes to a page tab', async () => {
    const { router } = renderMenu()
    await screen.findByText('page')
    const user = userEvent.setup()
    await user.keyboard('{Control>}k{/Control}')
    const menu = await screen.findByRole('dialog', { name: 'Command menu' })
    await user.type(within(menu).getByRole('combobox'), 'duplicates')
    await user.click(within(menu).getByRole('option', { name: /Library: Duplicates/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/library'))
    expect(router.state.location.search).toEqual({ view: 'duplicates' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
  })

  it('finds a video in the library and opens it', async () => {
    stubApi({
      'GET /api/library': (request) => {
        expect(new URL(request.url).searchParams.get('q')).toBe('Clip')
        return json(200, {
          videos: [video(7)],
          total: 1,
          has_more: false,
          total_size: 1,
          library_size: 1,
          library_count: 1,
        })
      },
    })
    const { router } = renderMenu()
    await screen.findByText('page')
    const user = userEvent.setup()
    await act(() => user.keyboard('{Meta>}k{/Meta}'))
    const menu = await screen.findByRole('dialog', { name: 'Command menu' })
    await user.type(within(menu).getByRole('combobox'), 'Clip')
    await user.click(await within(menu).findByRole('option', { name: /Alice — Clip 7/ }))
    await waitFor(() => expect(router.state.location.search).toEqual({ video: 7 }))
  })
})
