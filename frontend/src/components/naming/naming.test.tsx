import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Draft } from '@/api/models'
import { draft } from '@/test/fixtures'
import { renderWithClient, stubApi } from '@/test/render'
import { NameFields, type NameValues } from './name-fields'
import { NamePreview } from './name-preview'
import { RECENT_KEY, rememberNames, resetRecentCache } from './recent'

const saved = (people: string[], collection: string | null): Draft =>
  draft('x', {
    people: people.map((text) => ({ text, match: 'exact', suggestion: '' })),
    collection: collection ? { text: collection, match: 'exact', suggestion: '' } : null,
  })

function Form({ initial, answer }: { initial: NameValues; answer?: Draft }) {
  const [values, setValues] = useState(initial)
  return (
    <>
      <NameFields idPrefix="t" values={values} onEdit={(patch) => setValues((v) => ({ ...v, ...patch }))} draft={answer} basis={values.title} />
      <output data-testid="people">{values.people}</output>
      <output data-testid="collection">{values.collection}</output>
    </>
  )
}

beforeEach(() => {
  localStorage.clear()
  resetRecentCache()
  stubApi({})   // nothing here may reach the server
})
afterEach(() => vi.unstubAllGlobals())

describe('recent names', () => {
  it('keeps the last five people and collections saved, newest first, each once', () => {
    rememberNames(saved(['Alice', 'Bob'], 'Lakes'))
    rememberNames(saved(['Carol', 'alice'], 'Peaks'))
    rememberNames(saved(['Dave', 'Erin', 'Frank'], null))
    rememberNames(saved(['Unknown'], 'Unknown'))
    const stored = JSON.parse(localStorage.getItem(RECENT_KEY)!) as { people: string[]; collections: string[] }
    expect(stored.people).toEqual(['Dave', 'Erin', 'Frank', 'Carol', 'alice'])
    expect(stored.collections).toEqual(['Peaks', 'Lakes'])
  })

  it('shows them as pills, leaving out what the field, a fill-in or the title already offers', async () => {
    rememberNames(saved(['Bob', 'Alice', 'Carol'], 'Clips'))
    rememberNames(saved([], 'Lakes'))
    const answer = draft('x', { found: [{ kind: 'people', name: 'Carol', title_without: 'Day' }] })
    renderWithClient(<Form initial={{ people: 'Alice', title: 'Carol Day', collection: '' }} answer={answer} />)

    const people = screen.getByRole('group', { name: 'People in the title' })
    // Alice is in the field and Carol is the title's own pill: only Bob is a recent one. The
    // field holds a name, so no Unknown fill-in.
    expect(within(people).getAllByRole('button').map((b) => b.textContent)).toEqual(['+ Carol', 'Bob'])
    await userEvent.click(within(people).getByRole('button', { name: 'Bob' }))
    expect(screen.getByTestId('people')).toHaveTextContent('Alice, Bob')

    const collections = screen.getByRole('group', { name: 'Collections in the title' })
    // The field is empty, so Clips is a fill-in already.
    expect(within(collections).getAllByRole('button').map((b) => b.textContent)).toEqual(['Lakes', 'Unknown', 'Clips'])
    await userEvent.click(within(collections).getByRole('button', { name: 'Lakes' }))
    expect(screen.getByTestId('collection')).toHaveTextContent('Lakes')
  })
})

describe('the saved-as block', () => {
  it('shows the whole file name, copies it, and lists its problems', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderWithClient(<NamePreview draft={draft('Alice - Day 1 - Lakes', { problems: ['Title is too long'] })} empty="—" ext=".mp4" />)
    const block = screen.getByRole('region', { name: 'Will be saved as' })
    expect(within(block).getByText('Alice - Day 1 - Lakes.mp4')).toBeInTheDocument()
    expect(within(block).getByText('Title is too long')).toBeInTheDocument()
    await act(() => userEvent.click(within(block).getByRole('button', { name: 'Copy the name' })))
    expect(writeText).toHaveBeenCalledWith('Alice - Day 1 - Lakes.mp4')
  })

  it('says what happens with no name yet, with nothing to copy', () => {
    renderWithClient(<NamePreview draft={undefined} empty="Named after the video's own title" />)
    expect(screen.getByText("Named after the video's own title")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy the name' })).not.toBeInTheDocument()
  })
})
