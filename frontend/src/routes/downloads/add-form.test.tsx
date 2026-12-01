import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Draft, NameOut, Role } from '@/api/models'
import { json, renderWithClient, stubApi } from '@/test/render'
import { AddForm } from './add-form'

afterEach(() => vi.unstubAllGlobals())

const TEXTS = ['TravelChannel42', 'Erin', 'Tokyo Alleys', 'City Walks', 'DevTube']
const GUESS: Role[] = ['title', 'people', 'title', 'collection', 'skip']

/** A stand-in for the server's naming: whatever roles it's given (or its guess), the fields
 * those roles make. The form must show exactly this, never work it out itself. */
function nameAnswer(roles: Role[] | null): NameOut {
  const r = roles ?? GUESS
  const of = (role: Role) => TEXTS.filter((_, i) => r[i] === role)
  const people = of('people').map((text) => ({ text, match: 'exact' as const, suggestion: '' }))
  const title = of('title').join(' - ')
  const coll = of('collection')[0]
  const stem = [people.map((p) => p.text).join(', '), title, coll].join(' - ')
  return {
    segments: TEXTS.map((text, i) => ({ text, site: i === 4, role: r[i]! })),
    people,
    title,
    collection: coll ? { text: coll, match: 'exact', suggestion: '' } : null,
    stem,
    problems: [],
    complete: true,
    same_as: title === 'Tokyo Alleys' ? ['City Walks/Erin - Tokyo Alleys - City Walks.mp4'] : [],
    found: [],
  }
}

function fieldsAnswer(body: { people: string; title: string; collection: string }): Draft {
  const dave = body.title.endsWith(' with Dave')
  return {
    people: body.people.split(', ').filter(Boolean).map((text) => ({ text, match: 'exact', suggestion: '' })),
    title: body.title,
    collection: body.collection ? { text: body.collection, match: 'exact', suggestion: '' } : null,
    stem: [body.people, body.title, body.collection].join(' - '),
    problems: [],
    complete: Boolean(body.people && body.title && body.collection),
    same_as: [],
    found: dave ? [{ kind: 'people', name: 'Dave', title_without: body.title.replace(' with Dave', '') }] : [],
  }
}

function serve() {
  const asked: { name: (Role[] | null)[]; added: unknown[] } = { name: [], added: [] }
  stubApi({
    'POST /api/name': async (req) => {
      const { roles } = (await req.json()) as { roles: Role[] | null }
      asked.name.push(roles)
      return json(200, nameAnswer(roles))
    },
    'POST /api/name/fields': async (req) => json(200, fieldsAnswer(await req.json())),
    'GET /api/suggest': () => json(200, { suggestions: [] }),
    'GET /api/downloads/seen': () => json(200, { seen: [] }),
    'POST /api/downloads': async (req) => {
      asked.added.push(await req.json())
      return json(201, { id: 9 })
    },
  })
  return asked
}

async function typeTitle() {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Link'), 'https://devtube.example/watch/x')
  await user.click(screen.getByLabelText('Page title'))
  await user.paste(TEXTS.slice(0, 4).join(' - ') + ' | DevTube')
  await screen.findByRole('list', { name: 'Segments' })
  return user
}

const segmentOrder = () =>
  within(screen.getByRole('list', { name: 'Segments' }))
    .getAllByRole('listitem')
    .map((li) => li.firstElementChild?.textContent)

describe('AddForm', () => {
  it("lists the server's segments people → title → collection → skipped, and fills the fields from its answer", async () => {
    serve()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    await typeTitle()
    expect(segmentOrder()).toEqual(['Erin', 'TravelChannel42', 'Tokyo Alleys', 'City Walks', 'DevTube'])
    expect(screen.getByLabelText('People')).toHaveValue('Erin')
    expect(screen.getByLabelText('Title')).toHaveValue('TravelChannel42 - Tokyo Alleys')
    expect(screen.getByLabelText('Collection')).toHaveValue('City Walks')
    expect(screen.getByRole('button', { name: 'DevTube: skip' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('sends a picked role by title position, the previous collection demoted, and shows the new answer', async () => {
    const asked = serve()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    const user = await typeTitle()
    await user.click(screen.getByRole('button', { name: 'TravelChannel42: skip' }))
    await vi.waitFor(() => expect(asked.name.at(-1)).toEqual(['skip', 'people', 'title', 'collection', 'skip']))
    await vi.waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue('Tokyo Alleys'))
    expect(segmentOrder()).toEqual(['Erin', 'Tokyo Alleys', 'City Walks', 'TravelChannel42', 'DevTube'])
    // The server's same_as answer is shown as a warning.
    expect(await screen.findByText(/Already in the library as City Walks\/Erin/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Tokyo Alleys: collection' }))
    await vi.waitFor(() => expect(asked.name.at(-1)).toEqual(['skip', 'people', 'collection', 'title', 'skip']))
    await vi.waitFor(() => expect(screen.getByLabelText('Collection')).toHaveValue('Tokyo Alleys'))
  })

  it('queues the link with the name and the roles the server answered', async () => {
    const asked = serve()
    const onDone = vi.fn()
    renderWithClient(<AddForm naming={null} onDone={onDone} />)
    const user = await typeTitle()
    await user.click(screen.getByRole('button', { name: 'Add to queue' }))
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(asked.added).toEqual([
      {
        url: 'https://devtube.example/watch/x',
        name: 'Erin - TravelChannel42 - Tokyo Alleys - City Walks',
        page_title: 'TravelChannel42 - Erin - Tokyo Alleys - City Walks | DevTube',
        roles: GUESS,
      },
    ])
  })

  it('applies a known-name pill only while the title is the one it was worked out on', async () => {
    serve()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    const user = await typeTitle()
    const title = screen.getByLabelText('Title')
    await user.click(title)
    await user.keyboard('{End} with Dave')
    const people = screen.getByRole('group', { name: 'People in the title' })
    await user.click(await within(people).findByRole('button', { name: 'Dave' }))
    expect(screen.getByLabelText('People')).toHaveValue('Erin, Dave')
    expect(title).toHaveValue('TravelChannel42 - Tokyo Alleys')
    // The title changed, so the pill is gone at once: a second click can't put the name back.
    expect(within(people).queryByRole('button', { name: 'Dave' })).not.toBeInTheDocument()
  })
})
