import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Draft, DownloadRow, NameOut, Role, Seen } from '@/api/models'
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

function fieldsAnswer(asked: { people: string; title: string; collection: string; fill_download?: boolean }): Draft {
  // The server's fill_download: blanks are Unknown and Clips when there's a title.
  const fill = asked.fill_download && asked.title.trim() !== ''
  const body = {
    people: asked.people || (fill ? 'Unknown' : ''),
    title: asked.title,
    collection: asked.collection || (fill ? 'Clips' : ''),
  }
  const dave = body.title.endsWith(' with Dave')
  return {
    people: body.people
      .split(', ')
      .filter(Boolean)
      .map((text) => ({ text, match: 'exact', suggestion: '' })),
    title: body.title,
    collection: body.collection ? { text: body.collection, match: 'exact', suggestion: '' } : null,
    stem: [body.people, body.title, body.collection].join(' - '),
    problems: [],
    complete: Boolean(body.people && body.title && body.collection),
    same_as: [],
    found: dave ? [{ kind: 'people', name: 'Dave', title_without: body.title.replace(' with Dave', '') }] : [],
  }
}

function serve({ seen = [], removeFails = false }: { seen?: Seen[]; removeFails?: boolean } = {}) {
  const asked: { name: (Role[] | null)[]; added: unknown[]; removed: string[] } = { name: [], added: [], removed: [] }
  stubApi({
    'POST /api/name': async (req) => {
      const { roles } = (await req.json()) as { roles: Role[] | null }
      asked.name.push(roles)
      return json(200, nameAnswer(roles))
    },
    'POST /api/name/fields': async (req) => json(200, fieldsAnswer(await req.json())),
    'GET /api/suggest': () => json(200, { suggestions: [] }),
    'GET /api/downloads/seen': () => json(200, { seen }),
    'POST /api/downloads': async (req) => {
      asked.added.push(await req.json())
      return json(201, { id: 9 })
    },
    'DELETE /api/downloads/5': () => {
      asked.removed.push('5')
      return removeFails ? json(500, { detail: 'nope' }) : json(200, {})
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
  it('waits for a title before showing the name fields, unless asked for them', async () => {
    serve()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    const empty = screen.getByRole('region', { name: 'Naming' })
    expect(empty).toHaveTextContent(/Paste the page's title/)
    // The bottom strip falls back to the video's own title.
    expect(screen.getByRole('region', { name: 'Will be saved as' })).toHaveTextContent("Named after the video's own title")
    expect(screen.queryByLabelText('People')).not.toBeInTheDocument()
    await userEvent.click(within(empty).getByRole('button', { name: 'Name it yourself' }))
    expect(screen.getByLabelText('People')).toBeInTheDocument()
    // No title, no name yet: Unknown is offered beside each empty field.
    expect(within(screen.getByRole('group', { name: 'Title fill-ins' })).getByRole('button', { name: 'Unknown' })).toBeInTheDocument()
  })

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

  it('queues with Ctrl+Enter from any field, and offers the Downloads page in the toast', async () => {
    const asked = serve()
    const success = vi.spyOn(toast, 'success')
    const onViewDownloads = vi.fn()
    renderWithClient(<AddForm naming={null} onDone={() => {}} onViewDownloads={onViewDownloads} />)
    const user = await typeTitle()
    // The name has no extension yet: the download decides it.
    expect(screen.getByRole('region', { name: 'Will be saved as' })).toHaveTextContent(
      /Erin - TravelChannel42 - Tokyo Alleys - City Walks$/,
    )
    await user.click(screen.getByLabelText('Link'))
    await user.keyboard('{Control>}{Enter}{/Control}')
    await vi.waitFor(() => expect(asked.added).toHaveLength(1))
    await vi.waitFor(() => expect(success).toHaveBeenCalled())
    const options = success.mock.calls[0]?.[1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe('View in Downloads')
    options.action.onClick()
    expect(onViewDownloads).toHaveBeenCalled()
    success.mockRestore()
  })

  it('queues with Ctrl+Enter from outside the form, once, and not while a dialog is open', async () => {
    const asked = serve()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    const user = await typeTitle()
    await user.click(screen.getByLabelText('Link'))
    ;(document.activeElement as HTMLElement).blur()
    expect(document.body).toHaveFocus()
    await user.keyboard('{Control>}{Enter}{/Control}')
    await vi.waitFor(() => expect(asked.added).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(asked.added).toHaveLength(1)
  })

  it('applies a known-name pill only while the title is the one it was worked out on', async () => {
    serve()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    const user = await typeTitle()
    const title = screen.getByLabelText('Title')
    await user.click(title)
    await user.keyboard('{End} with Dave')
    // The row of pills shows once the title gives a name away (People holds Erin, so no
    // Unknown fill-in before that).
    const people = await screen.findByRole('group', { name: 'People in the title' })
    await user.click(await within(people).findByRole('button', { name: 'Dave' }))
    expect(screen.getByLabelText('People')).toHaveValue('Erin, Dave')
    expect(title).toHaveValue('TravelChannel42 - Tokyo Alleys')
    // The title changed, so the pill is gone at once: a second click can't put the name back.
    expect(within(people).queryByRole('button', { name: 'Dave' })).not.toBeInTheDocument()
  })

  it('colours each segment row by its role', async () => {
    serve()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    await typeTitle()
    const rows = within(screen.getByRole('list', { name: 'Segments' })).getAllByRole('listitem')
    expect(rows.map((r) => r.dataset.role)).toEqual(['people', 'title', 'title', 'collection', 'skip'])
    expect(rows[0]).toHaveClass('bg-role-people-muted')
    expect(rows[3]).toHaveClass('bg-role-collection-muted')
    expect(screen.getByRole('button', { name: 'Erin: people' })).toHaveClass('aria-pressed:bg-role-people')
  })

  describe('a duplicate', () => {
    const SEEN: Seen = {
      added_at: '2026-01-05T10:00:00',
      name: 'Old - Name - Coll',
      status: 'imported',
      where: 'a/b.mp4',
      present: true,
    }

    it('asks before queueing a link downloaded before, and queues on "Add anyway"', async () => {
      const asked = serve({ seen: [SEEN] })
      const onDone = vi.fn()
      renderWithClient(<AddForm naming={null} onDone={onDone} />)
      const user = await typeTitle()
      await screen.findByText(/Already downloaded on/)
      await user.click(screen.getByRole('button', { name: 'Add to queue' }))
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText(/You already downloaded this link/)).toBeInTheDocument()
      expect(asked.added).toEqual([])

      // The shortcut does nothing while the dialog is open.
      await user.keyboard('{Control>}{Enter}{/Control}')
      await new Promise((r) => setTimeout(r, 50))
      expect(asked.added).toEqual([])

      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(asked.added).toEqual([])

      await user.click(screen.getByRole('button', { name: 'Add to queue' }))
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add anyway' }))
      await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
      expect(asked.added).toHaveLength(1)
    })

    it('asks when the server says the name is already in the library', async () => {
      const asked = serve()
      renderWithClient(<AddForm naming={null} onDone={() => {}} />)
      const user = await typeTitle()
      await user.click(screen.getByRole('button', { name: 'TravelChannel42: skip' }))
      await screen.findByText(/Already in the library as City Walks\/Erin/)
      await user.click(screen.getByRole('button', { name: 'Add to queue' }))
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText(/already in the library as City Walks\/Erin/)).toBeInTheDocument()
      expect(asked.added).toEqual([])
    })
  })

  describe('re-adding', () => {
    const OLD = {
      id: 5,
      url: 'https://devtube.example/watch/old',
      name: '',
      page_title: TEXTS.slice(0, 4).join(' - ') + ' | DevTube',
      status: 'cancelled',
    } as DownloadRow

    it('starts from the old link and title, then queues it and removes the old entry', async () => {
      const asked = serve()
      const onDone = vi.fn()
      renderWithClient(<AddForm naming={null} reAdd={OLD} onDone={onDone} />)
      expect(screen.getByText('Re-add a download')).toBeInTheDocument()
      expect(screen.getByLabelText('Link')).toHaveValue(OLD.url)
      expect(screen.getByLabelText('Page title')).toHaveValue(OLD.page_title)
      const user = userEvent.setup()
      await user.click(await screen.findByRole('button', { name: 'Add to queue' }))
      await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
      expect(asked.added).toHaveLength(1)
      expect(asked.removed).toEqual(['5'])
    })

    it('still finishes when the old entry cannot be removed', async () => {
      const asked = serve({ removeFails: true })
      const onDone = vi.fn()
      renderWithClient(<AddForm naming={null} reAdd={OLD} onDone={onDone} />)
      const user = userEvent.setup()
      await user.click(await screen.findByRole('button', { name: 'Add to queue' }))
      await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
      expect(asked.added).toHaveLength(1)
    })
  })

  it('lets name fields sent with a link win over the segments for theirs, until a role is picked', async () => {
    const asked = serve()
    const pageTitle = TEXTS.slice(0, 4).join(' - ') + ' | DevTube'
    const sent = { seq: 1, url: 'https://devtube.example/watch/x', title: pageTitle, named: { people: 'Sam', collection: 'Trips' } }
    const user = userEvent.setup()
    renderWithClient(<AddForm naming={null} sent={sent} onDone={() => {}} />)
    await screen.findByRole('list', { name: 'Segments' })
    // Title from the segments; people and collection as sent.
    await vi.waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue('TravelChannel42 - Tokyo Alleys'))
    expect(screen.getByLabelText('People')).toHaveValue('Sam')
    expect(screen.getByLabelText('Collection')).toHaveValue('Trips')
    await vi.waitFor(() =>
      expect(screen.getByRole('region', { name: 'Will be saved as' })).toHaveTextContent(/Sam - TravelChannel42 - Tokyo Alleys - Trips$/),
    )
    await user.click(screen.getByRole('button', { name: 'Add to queue' }))
    await vi.waitFor(() => expect(asked.added).toHaveLength(1))
    expect(asked.added[0]).toMatchObject({ name: 'Sam - TravelChannel42 - Tokyo Alleys - Trips', page_title: pageTitle })

    // A role picked by hand: the segments drive every field again.
    await user.click(screen.getByRole('button', { name: 'TravelChannel42: skip' }))
    await vi.waitFor(() => expect(screen.getByLabelText('People')).toHaveValue('Erin'))
    expect(screen.getByLabelText('Collection')).toHaveValue('City Walks')
  })

  it('shows sent name fields without a page title to split', async () => {
    serve()
    const sent = { seq: 1, url: 'https://devtube.example/watch/x', title: '', named: { title: 'Tokyo Alleys' } }
    renderWithClient(<AddForm naming={null} sent={sent} onDone={() => {}} />)
    expect(screen.getByLabelText('Title')).toHaveValue('Tokyo Alleys')
    expect(screen.getByLabelText('People')).toHaveValue('')
  })

  it('saves a blank People as Unknown and a blank Collection as Clips, shown as placeholders', async () => {
    const asked = serve()
    const user = userEvent.setup()
    renderWithClient(<AddForm naming={null} onDone={() => {}} />)
    await user.type(screen.getByLabelText('Link'), 'https://devtube.example/watch/x')
    await user.click(screen.getByRole('button', { name: 'Name it yourself' }))
    await user.type(screen.getByLabelText('Title'), 'Day 1')
    expect(screen.getByLabelText('People')).toHaveAttribute('placeholder', 'Unknown')
    expect(screen.getByLabelText('Collection')).toHaveAttribute('placeholder', 'Clips')
    await vi.waitFor(() =>
      expect(screen.getByRole('region', { name: 'Will be saved as' })).toHaveTextContent(/Unknown - Day 1 - Clips$/),
    )
    await user.click(screen.getByRole('button', { name: 'Add to queue' }))
    await vi.waitFor(() => expect(asked.added).toHaveLength(1))
    expect(asked.added[0]).toMatchObject({ name: 'Unknown - Day 1 - Clips' })
  })
})
