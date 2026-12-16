import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { COPY_CARD, FRAMES, KEEP_ALL, KEEP_ONE } from './card-keys'
import { CardKeys } from './card-keys-hint'

const pressed = vi.fn()
beforeEach(() => {
  pressed.mockClear()
  Element.prototype.scrollIntoView = vi.fn()
})

function Page({ cards = ['a', 'b', 'c'], dialog = false }: { cards?: string[]; dialog?: boolean }) {
  return (
    <>
      <CardKeys />
      <input aria-label="Search" />
      {cards.map((card) => (
        <div key={card} {...COPY_CARD} role="region" aria-label={card}>
          <button {...KEEP_ONE} onClick={() => pressed(`${card}1`)} />
          <button {...KEEP_ONE} onClick={() => pressed(`${card}2`)} />
          <button {...KEEP_ALL} onClick={() => pressed(`${card} all`)} />
          <button {...FRAMES} onClick={() => pressed(`${card} frames`)} />
        </div>
      ))}
      {dialog && <div role="dialog" />}
    </>
  )
}
const card = (name: string) => screen.getByRole('region', { name })

describe("the copy cards' keys", () => {
  it('move between the cards and stop at either end', async () => {
    render(<Page />)
    await userEvent.keyboard('j')
    expect(card('a')).toHaveFocus()
    await userEvent.keyboard('jjjj')
    expect(card('c')).toHaveFocus()
    await userEvent.keyboard('k')
    expect(card('b')).toHaveFocus()
  })

  it("press the focused card's own buttons", async () => {
    render(<Page />)
    await userEvent.keyboard('jj12bf3')
    expect(pressed.mock.calls.flat()).toEqual(['b1', 'b2', 'b all', 'b frames'])
  })

  it('only go to a card while none has the focus', async () => {
    render(<Page />)
    await userEvent.keyboard('1')
    expect(pressed).not.toHaveBeenCalled()
    expect(card('a')).toHaveFocus()
    await userEvent.keyboard('1')
    expect(pressed).toHaveBeenCalledExactlyOnceWith('a1')
  })

  it('go on with the card that took the place of one that was settled', async () => {
    const { rerender } = render(<Page />)
    await userEvent.keyboard('jj')
    rerender(<Page cards={['a', 'c']} />)
    expect(document.body).toHaveFocus()
    await userEvent.keyboard('j')
    expect(card('c')).toHaveFocus()
  })

  it('are text in a field, and nothing with a modifier or under a dialog', async () => {
    const { rerender } = render(<Page />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Search' }), 'j1b')
    expect(screen.getByRole('textbox', { name: 'Search' })).toHaveValue('j1b')
    card('a').focus()
    await userEvent.keyboard('{Control>}1{/Control}{Meta>}b{/Meta}{Alt>}f{/Alt}')
    rerender(<Page dialog />)
    await userEvent.keyboard('1bfj')
    expect(card('a')).toHaveFocus()
    expect(pressed).not.toHaveBeenCalled()
  })
})
