import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '@/lib/query-client'
import { FilterBar } from './filters'
import { parseSearch } from './search'

const people = [
  { name: 'Alice', count: 3 },
  { name: 'Alicia', count: 1 },
  { name: 'Bob', count: 2 },
]

function setup(search: Record<string, unknown> = {}) {
  const onChange = vi.fn()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <FilterBar
        search={parseSearch(search)}
        onChange={onChange}
        people={people}
        collections={[{ name: 'Lakes', count: 4 }]}
        desc={false}
      />
    </QueryClientProvider>,
  )
  return onChange
}

describe('the Library filters and the URL', () => {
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

  it('clears the search at once with its x, and has no x while empty', async () => {
    const onChange = setup({ q: 'sunset' })
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(onChange).toHaveBeenCalledWith({ q: undefined }, { replace: true })
    const box = screen.getByRole('searchbox', { name: 'Search names' })
    expect(box).toHaveValue('')
    expect(box).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
  })

  it('clears the resolution with its x, shown only while one is picked', async () => {
    const onChange = setup({ resolution: '720p' })
    await userEvent.click(screen.getByRole('button', { name: 'Clear resolution' }))
    expect(onChange).toHaveBeenCalledWith({ resolution: undefined })
  })

  it('has no resolution x while any resolution goes', () => {
    setup({})
    expect(screen.queryByRole('button', { name: 'Clear resolution' })).not.toBeInTheDocument()
  })

  it('picks a person from the list by exactly that name', async () => {
    const onChange = setup({})
    await userEvent.click(screen.getByRole('combobox', { name: 'Person' }))
    // "Alice" and "Alicia" both match what a user might type; the pick is one of them exactly.
    await userEvent.click(await screen.findByRole('option', { name: /^Alicia/ }))
    expect(onChange).toHaveBeenCalledWith({ person: 'Alicia', person_has: undefined })
  })

  it('searches a collection by part of its name, or one the list does not have', async () => {
    const onChange = setup({})
    const box = screen.getByRole('combobox', { name: 'Collection' })
    await userEvent.click(box)
    await userEvent.keyboard('ake')
    // Offered first and highlighted, so Enter takes it.
    expect(await screen.findByRole('option', { name: /Any containing.*ake/ })).toBeInTheDocument()
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledWith({ collection: undefined, collection_has: 'ake' })
  })

  it('shows a partial search from the URL, and picking a name replaces it', async () => {
    const onChange = setup({ person_has: 'ali' })
    expect(screen.getByRole('combobox', { name: 'Person' })).toHaveValue('ali')
    expect(screen.getByText('Any person containing this')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Filters \(1\)/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: 'Person' }))
    await userEvent.click(await screen.findByRole('option', { name: /^Bob/ }))
    expect(onChange).toHaveBeenCalledWith({ person: 'Bob', person_has: undefined })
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
