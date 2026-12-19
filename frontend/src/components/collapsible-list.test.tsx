import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { Item, ItemTitle } from '@/components/ui/item'
import { CollapsibleList } from './collapsible-list'

const names = (n: number) => Array.from({ length: n }, (_, i) => `Name ${i + 1}`)

function List({ items, filter = true }: { items: string[]; filter?: boolean }) {
  return (
    <CollapsibleList
      items={items}
      label="Names"
      filterText={filter ? (t) => t : undefined}
      render={(t) => (
        <Item key={t} role="listitem">
          <ItemTitle>{t}</ItemTitle>
        </Item>
      )}
    />
  )
}

const shown = () =>
  within(screen.getByRole('list', { name: 'Names' }))
    .getAllByRole('listitem')
    .map((li) => li.textContent)

describe('CollapsibleList', () => {
  it('shows a short list whole, with no button or filter', () => {
    render(<List items={names(5)} />)
    expect(shown()).toHaveLength(5)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })

  it('shows the first five of a long one until "Show all"', async () => {
    render(<List items={names(7)} filter={false} />)
    expect(shown()).toEqual(names(5))
    await userEvent.click(screen.getByRole('button', { name: 'Show all 7' }))
    expect(shown()).toEqual(names(7))
    await userEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(shown()).toHaveLength(5)
  })

  it('offers a filter from ten items, showing every match', async () => {
    render(<List items={names(12)} />)
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter names' }), '1')
    expect(shown()).toEqual(['Name 1', 'Name 10', 'Name 11', 'Name 12'])
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('searchbox'), 'x')
    expect(screen.getByText('Nothing matches.')).toBeInTheDocument()
  })
})
