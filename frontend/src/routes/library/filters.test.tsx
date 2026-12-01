import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '@/lib/query-client'
import { FilterBar } from './filters'
import { parseSearch } from './search'

const people = [{ name: 'Alice', count: 3 }, { name: 'Alicia', count: 1 }, { name: 'Bob', count: 2 }]

function setup(search: Record<string, unknown> = {}) {
  const onChange = vi.fn()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <FilterBar search={parseSearch(search)} onChange={onChange} people={people} collections={[{ name: 'Lakes', count: 4 }]} desc={false} />
    </QueryClientProvider>,
  )
  return onChange
}

describe('the Library filters and the URL', () => {
  it('shows the view the URL names and changes it through the URL', async () => {
    const onChange = setup({ view: 'duplicates' })
    expect(screen.getByRole('button', { name: 'Duplicates' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Parts' }))
    expect(onChange).toHaveBeenCalledWith({ view: 'parts' })
  })

  it('puts the search text in the URL after a pause, not on every key', async () => {
    const onChange = setup({})
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search names' }), 'lake')
    expect(onChange).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith({ q: 'lake' }, { replace: true }))
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('shows the search from the URL', () => {
    setup({ q: 'sunset' })
    expect(screen.getByRole('searchbox', { name: 'Search names' })).toHaveValue('sunset')
  })

  it('picks a person from the list by exactly that name', async () => {
    const onChange = setup({})
    await userEvent.click(screen.getByRole('combobox', { name: 'Person' }))
    // "Alice" and "Alicia" both match what a user might type; the pick is one of them exactly.
    await userEvent.click(await screen.findByRole('option', { name: /^Alicia/ }))
    expect(onChange).toHaveBeenCalledWith({ person: 'Alicia' })
  })

  it('counts the filters set, and a new sort order starts in its own direction', async () => {
    const onChange = setup({ person: 'Bob', resolution: '720p', sort: 'size', order: 'asc' })
    expect(screen.getByRole('button', { name: /Filters \(3\)/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Ascending, switch to descending/ }))
    expect(onChange).toHaveBeenCalledWith({ order: 'desc' })
  })

  it('hides the filters that do not apply to Parts', () => {
    setup({ view: 'parts' })
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Person' })).not.toBeInTheDocument()
  })
})
