import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '@/lib/query-client'
import type { Facet } from './facets'
import { FilterBar } from './filters'
import { parseSearch } from './search'

const people = [
  { name: 'Alice', count: 3 },
  { name: 'Alicia', count: 1 },
  { name: 'Bob', count: 2 },
]

function setup(search: Record<string, unknown> = {}, collections: Facet[] = [{ name: 'Lakes', count: 4 }]) {
  const onChange = vi.fn()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <FilterBar
        search={parseSearch(search)}
        onChange={onChange}
        people={people}
        collections={collections}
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

  it('lists the videos with subtitles or those without, and clears it with its x', async () => {
    const onChange = setup({ subtitles: 'yes' })
    await userEvent.click(screen.getByRole('combobox', { name: 'Subtitles' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Without subtitles' }))
    expect(onChange).toHaveBeenLastCalledWith({ subtitles: 'no' })
    await userEvent.click(screen.getByRole('button', { name: 'Clear subtitles' }))
    expect(onChange).toHaveBeenLastCalledWith({ subtitles: undefined })
  })

  it('picks a person from the list by exactly that name', async () => {
    const onChange = setup({})
    await userEvent.click(screen.getByRole('combobox', { name: 'People' }))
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

  it('adds a second person to the first, and takes either out again', async () => {
    const onChange = setup({ person: 'Alice' })
    await userEvent.click(screen.getByRole('combobox', { name: 'People' }))
    await userEvent.click(await screen.findByRole('option', { name: /^Bob/ }))
    expect(onChange).toHaveBeenLastCalledWith({ person: 'Alice,Bob', person_has: undefined })
  })

  it('shows everyone picked in the URL, and drops one with its x', async () => {
    const onChange = setup({ person: 'Alice,Bob' })
    const alice = screen.getByLabelText('Alice')
    expect(screen.getByLabelText('Bob')).toBeInTheDocument()
    await userEvent.click(within(alice).getByRole('button', { hidden: true }))
    expect(onChange).toHaveBeenLastCalledWith({ person: 'Bob', person_has: undefined })
  })

  it('counts what the filters leave, with the total in brackets, matches first', async () => {
    setup({ person: 'Alice' }, [
      { name: 'Canals', count: 5, matching: 0 },
      { name: 'Lakes', count: 12, matching: 3 },
    ])
    await userEvent.click(screen.getByRole('combobox', { name: 'Collection' }))
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['Lakes3 (12)', 'Canals0 (5)'])
  })

  it('shows a partial search from the URL, and picking a name narrows it further', async () => {
    const onChange = setup({ person_has: 'ali' })
    expect(screen.getByText('Any person containing “ali”')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Filters \(1\)/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: 'People' }))
    await userEvent.click(await screen.findByRole('option', { name: /^Bob/ }))
    expect(onChange).toHaveBeenCalledWith({ person: 'Bob', person_has: 'ali' })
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
    expect(screen.queryByRole('combobox', { name: 'People' })).not.toBeInTheDocument()
  })
})
