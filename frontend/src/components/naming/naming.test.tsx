import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Draft } from '@/api/models'
import { draft } from '@/test/fixtures'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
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
      <NameFields
        idPrefix="t"
        values={values}
        onEdit={(patch) => setValues((v) => ({ ...v, ...patch }))}
        draft={answer}
        basis={values.title}
      />
      <output data-testid="people">{values.people}</output>
      <output data-testid="collection">{values.collection}</output>
    </>
  )
}

beforeEach(() => {
  localStorage.clear()
  resetRecentCache()
  stubApi({}) // nothing here may reach the server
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
    expect(
      within(people)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['+ Carol', 'Bob'])
    await userEvent.click(within(people).getByRole('button', { name: 'Bob' }))
    expect(screen.getByTestId('people')).toHaveTextContent('Alice, Bob')

    const collections = screen.getByRole('group', { name: 'Collections in the title' })
    // The field is empty, so Clips is a fill-in already.
    expect(
      within(collections)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Lakes', 'Unknown', 'Clips'])
    await userEvent.click(within(collections).getByRole('button', { name: 'Lakes' }))
    expect(screen.getByTestId('collection')).toHaveTextContent('Lakes')
  })
})

describe('the saved-as block', () => {
  it('shows the whole file name, copies it, and lists its problems', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderWithClient(
      <NamePreview draft={draft('Alice - Day 1 - Lakes', { problems: ['Title is too long'] })} empty="—" ext=".mp4" />,
    )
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

describe('did you mean', () => {
  it('takes the spelling and asks the server to remember it', async () => {
    resetPosted()
    stubApi({ 'POST /api/name/accept': record('accept', () => json(200, { ok: true })) })
    const answer = draft('x', {
      people: [
        { text: 'Alice', match: 'exact', suggestion: '' },
        { text: 'Atri-oc', match: 'loose', suggestion: 'Atrioc' },
      ],
      collection: { text: 'lemonade-stand', match: 'loose', suggestion: 'Lemonade Stand' },
    })
    renderWithClient(
      <Form initial={{ people: 'Alice, Atri-oc', title: 'T', collection: 'lemonade-stand' }} answer={answer} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'did you mean Atrioc?' }))
    expect(screen.getByTestId('people')).toHaveTextContent('Alice, Atrioc')
    await userEvent.click(screen.getByRole('button', { name: 'did you mean Lemonade Stand?' }))
    expect(screen.getByTestId('collection')).toHaveTextContent('Lemonade Stand')
    await vi.waitFor(() =>
      expect(posted.accept).toEqual([
        { kind: 'people', text: 'Atri-oc', spelling: 'Atrioc' },
        { kind: 'collection', text: 'lemonade-stand', spelling: 'Lemonade Stand' },
      ]),
    )
  })
})

describe('completing a name', () => {
  beforeEach(() => {
    stubApi({
      'GET /api/suggest': (req) => {
        const q = new URL(req.url).searchParams.get('q') ?? ''
        const names = ['Atrioc', 'Alice', 'Lemonade Stand', 'Lakes']
        return json(200, { suggestions: names.filter((n) => n.toLowerCase().startsWith(q.toLowerCase())) })
      },
    })
  })

  it('takes the first suggestion with Tab, for the name being typed, and Tab then moves on', async () => {
    const user = userEvent.setup()
    renderWithClient(<Form initial={{ people: '', title: 'T', collection: '' }} />)
    await user.click(screen.getByLabelText('People'))
    await user.keyboard('Bob, at')
    await screen.findByRole('option', { name: 'Atrioc' })
    await user.keyboard('{Tab}')
    expect(screen.getByTestId('people')).toHaveTextContent('Bob, Atrioc')
    expect(screen.getByLabelText('People')).toHaveFocus()
    await user.keyboard('{Tab}')
    expect(screen.getByLabelText('People')).not.toHaveFocus()
  })

  it('takes another suggestion chosen with the arrows', async () => {
    const user = userEvent.setup()
    renderWithClient(<Form initial={{ people: '', title: 'T', collection: '' }} />)
    await user.click(screen.getByLabelText('Collection'))
    await user.keyboard('l')
    await screen.findByRole('option', { name: 'Lakes' })
    await user.keyboard('{ArrowDown}{Tab}')
    expect(screen.getByTestId('collection')).toHaveTextContent('Lakes')
  })
})

describe('the People field', () => {
  const start = (people: string, answer?: Draft) => {
    renderWithClient(<Form initial={{ people, title: 'T', collection: '' }} answer={answer} />)
    return userEvent.setup()
  }
  const box = () => screen.getByLabelText('People')
  const value = () => screen.getByTestId('people').textContent
  const pills = () => screen.queryAllByRole('button', { name: /^Edit / }).map((b) => b.textContent)

  it('shows a pill for each person, and × takes one out', async () => {
    const user = start('Alice, Bob & Carol')
    expect(pills()).toEqual(['Alice', 'Bob', 'Carol'])
    await user.click(screen.getByRole('button', { name: 'Remove Bob' }))
    expect(value()).toBe('Alice, Carol')
    expect(box()).toHaveFocus()
  })

  it('makes a pill at a comma, at Enter and on leaving, and counts what is still being typed', async () => {
    const user = start('')
    await user.click(box())
    await user.keyboard('Alice,')
    expect(pills()).toEqual(['Alice'])
    await user.keyboard(' Bob')
    expect(pills()).toEqual(['Alice'])
    expect(value()).toBe('Alice, Bob')
    await user.keyboard('{Enter}')
    expect(pills()).toEqual(['Alice', 'Bob'])
    await user.keyboard('Carol')
    await user.tab()
    expect(pills()).toEqual(['Alice', 'Bob', 'Carol'])
    expect(value()).toBe('Alice, Bob, Carol')
  })

  it('splits on a whole "and" or "x", never inside a name', async () => {
    const user = start('')
    await user.click(box())
    await user.keyboard('Xavier and Andy x Max')
    expect(pills()).toEqual(['Xavier', 'Andy'])
    expect(box()).toHaveValue('Max')
  })

  it('makes a pill of every pasted name', async () => {
    const user = start('')
    await user.click(box())
    await user.paste('Alice & Bob, Carol')
    expect(pills()).toEqual(['Alice', 'Bob', 'Carol'])
    expect(value()).toBe('Alice, Bob, Carol')
  })

  it('leaves out a person who is there already', async () => {
    const user = start('Alice')
    await user.click(box())
    await user.keyboard('alice,')
    expect(value()).toBe('Alice')
  })

  it('opens the last pill with Backspace, whole', async () => {
    const user = start('Alice, Bob')
    await user.click(box())
    await user.keyboard('{Backspace}')
    expect(pills()).toEqual(['Alice'])
    expect(box()).toHaveValue('Bob')
    await user.keyboard('by{Enter}')
    expect(value()).toBe('Alice, Bobby')
  })

  it('opens a clicked pill to correct it in its place', async () => {
    const user = start('Alcie, Bob')
    await user.click(screen.getByRole('button', { name: 'Edit Alcie' }))
    expect(box()).toHaveFocus()
    expect(box()).toHaveValue('Alcie')
    await user.clear(box())
    await user.keyboard('Alice{Enter}')
    expect(pills()).toEqual(['Alice', 'Bob'])
    expect(value()).toBe('Alice, Bob')
  })

  it('keeps what was being typed when another pill is opened', async () => {
    const user = start('Alice, Bob')
    await user.click(box())
    await user.keyboard('Carol')
    await user.click(screen.getByRole('button', { name: 'Edit Alice' }))
    expect(value()).toBe('Alice, Bob, Carol')
    expect(box()).toHaveValue('Alice')
  })

  it('drops Unknown once somebody is named', async () => {
    const user = start('Unknown')
    await user.click(box())
    await user.keyboard('Alice')
    expect(value()).toBe('Alice')
  })

  it('leaves the people alone at Escape', async () => {
    const user = start('Alice, Bob')
    await user.click(box())
    await user.keyboard('{Escape}{Escape}')
    expect(value()).toBe('Alice, Bob')
  })

  it("wears the server's verdict on each name", () => {
    start(
      'Alice, Zed',
      draft('x', {
        people: [
          { text: 'Alice', match: 'exact', suggestion: '' },
          { text: 'Zed', match: 'new', suggestion: '' },
        ],
      }),
    )
    const pill = (name: string) => screen.getByRole('button', { name: `Edit ${name}` }).parentElement!
    expect(within(pill('Zed')).getByText('new')).toBeInTheDocument()
    expect(within(pill('Alice')).queryByText('new')).not.toBeInTheDocument()
  })
})

describe('the Collection field', () => {
  const start = (collection: string, answer?: Draft) => {
    renderWithClient(<Form initial={{ people: 'Alice', title: 'T', collection }} answer={answer} />)
    return userEvent.setup()
  }
  const box = () => screen.getByLabelText('Collection')
  const value = () => screen.getByTestId('collection').textContent
  const pill = () => screen.queryByRole('button', { name: /^Edit (?!Alice)/ })?.textContent

  it("is one pill, a comma or an and in it, wearing the server's verdict", () => {
    start(
      'Lakes, Hills and Peaks',
      draft('x', {
        collection: { text: 'Lakes, Hills and Peaks', match: 'new', suggestion: '' },
      }),
    )
    expect(pill()).toBe('Lakes, Hills and Peaks')
    expect(within(screen.getByLabelText('Lakes, Hills and Peaks')).getByText('new')).toBeInTheDocument()
  })

  it("doesn't put the verdict on an earlier text on this one", () => {
    start('Lakes', draft('x', { collection: { text: 'Lake', match: 'new', suggestion: '' } }))
    expect(screen.queryByText('new')).not.toBeInTheDocument()
  })

  it('counts what is typed at once, and makes it a pill at Enter or on leaving', async () => {
    const user = start('')
    await user.click(box())
    await user.keyboard('Lakes')
    expect(value()).toBe('Lakes')
    expect(pill()).toBeUndefined()
    await user.keyboard('{Enter}')
    expect(pill()).toBe('Lakes')
    expect(box()).toHaveFocus()
    await user.keyboard('Peaks')
    expect(value()).toBe('Peaks')
    await user.tab()
    expect(pill()).toBe('Peaks')
  })

  it('opens the pill to correct it, by a click on it or by going into the field', async () => {
    const user = start('Laks')
    await user.click(screen.getByRole('button', { name: 'Edit Laks' }))
    expect(box()).toHaveFocus()
    expect(box()).toHaveValue('Laks')
    await user.clear(box())
    await user.keyboard('Lakes{Enter}{Backspace}')
    expect(box()).toHaveValue('Lakes')
    await user.tab()
    await user.click(box())
    expect(box()).toHaveValue('Lakes')
  })

  it('is emptied by ×, never by Escape', async () => {
    const user = start('Lakes')
    await user.click(box())
    await user.keyboard('{Escape}{Escape}')
    expect(value()).toBe('Lakes')
    await user.tab()
    await user.click(screen.getByRole('button', { name: 'Remove Lakes' }))
    expect(value()).toBe('')
    expect(box()).toHaveFocus()
  })
})

describe('title pills', () => {
  it('offer to take a date, a repeated name or a skipped one out of the Title', async () => {
    const answer = draft('x', {
      found: [
        { kind: 'skip', name: 'TrailTV', title_without: 'Day 3 - Lakes / 20.02.2023' },
        { kind: 'repeat', name: 'Lakes', title_without: 'Day 3 with TrailTV / 20.02.2023' },
        { kind: 'date', name: '20.02.2023', title_without: 'Day 3 with TrailTV - Lakes' },
      ],
    })
    renderWithClient(
      <Form
        initial={{ people: '', title: 'Day 3 with TrailTV - Lakes / 20.02.2023', collection: 'Lakes' }}
        answer={answer}
      />,
    )
    const pills = screen.getByRole('group', { name: 'Title suggestions' })
    expect(
      within(pills)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Take out TrailTV', 'Take out Lakes', 'Take out 20.02.2023'])
    await userEvent.click(within(pills).getByRole('button', { name: 'Take out 20.02.2023' }))
    expect(screen.getByLabelText('Title')).toHaveValue('Day 3 with TrailTV - Lakes')
  })
})

describe('NamePreview', () => {
  it('says when the same video is already on its way in', () => {
    renderWithClient(
      <NamePreview
        draft={draft('Erin - Day 9 - Peaks', {
          on_the_way: [{ name: 'Erin - Day 9 - Peaks', stage: 'encoding', percent: 10, download_id: null }],
        })}
        empty=""
      />,
    )
    expect(
      screen.getByText(/On its way into the library already \(Erin - Day 9 - Peaks, encoding\)/),
    ).toBeInTheDocument()
  })
})
