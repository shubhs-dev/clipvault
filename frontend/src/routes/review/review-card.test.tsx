import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReviewItem } from '@/api/models'
import { draft, video } from '@/test/fixtures'
import { json, posted, record, renderWithRouter, resetPosted, stubApi } from '@/test/render'
import { ReviewCard } from './review-card'

afterEach(() => vi.unstubAllGlobals())

const copy = video(1, { filename: 'Alice - Sunset - Lakes [1080p].mp4', height: 1080, size: 9_000_000 })
const parked = (over: Partial<ReviewItem> = {}): ReviewItem => ({
  ...video(2, {
    filename: 'Alice - Sunset - Lakes.mp4',
    title: 'Sunset',
    height: 480,
    resolution: '480p',
    size: 2_000_000,
    status: 'review',
    reason: 'downgrade',
    tags: [],
  }),
  library_copy: copy,
  judgement: null,
  ...over,
})

// The server's verdict follows the title it was asked about, as the real one does.
const byTitle = async (request: Request) => {
  const { title } = (await request.json()) as { title: string }
  return json(200, draft(`Alice - ${title} - Lakes`))
}

function api(fields: (request: Request) => Response | Promise<Response> = byTitle) {
  resetPosted()
  stubApi({
    'POST /api/library/decide': record('decide', () => json(200, { ok: true })),
    'POST /api/name/fields': fields,
    'GET /api/suggest': () => json(200, { suggestions: [] }),
  })
}

describe('a Review card', () => {
  it('shows the parked file beside its library copy, with why and the copy to keep', async () => {
    api()
    const judgement = { suggested: 1, why: 'Higher resolution', best: [[], ['resolution' as const]] }
    renderWithRouter(<ReviewCard item={parked({ judgement })} />)
    expect(await screen.findByText("Lower resolution than the library's copy")).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: /Waiting in review.*Alice - Sunset - Lakes\.mp4/ }),
    ).not.toHaveTextContent('Suggested')
    expect(screen.getByRole('columnheader', { name: /In the library/ })).toHaveTextContent(
      /Suggested.*Higher resolution\./,
    )
    const cells = within(screen.getByRole('row', { name: /^Resolution/ })).getAllByRole('cell')
    expect(cells.map((c) => c.textContent)).toEqual(['480p', '1080p(better)'])
  })

  it('keeps this one only after a confirmation that names what is trashed', async () => {
    api()
    renderWithRouter(<ReviewCard item={parked()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Keep only Alice - Sunset - Lakes.mp4…' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Keep this one and trash the other?' })
    expect(within(sure).getByText('Alice - Sunset - Lakes [1080p].mp4')).toBeInTheDocument()
    expect(posted.decide).toBeUndefined()
    await userEvent.click(within(sure).getByRole('button', { name: 'Move 1 to Trash' }))
    await vi.waitFor(() => expect(posted.decide).toEqual([{ id: 2, keep: 'new' }]))
  })

  it("keeps the library's copy by confirming too", async () => {
    api()
    renderWithRouter(<ReviewCard item={parked()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Keep only Alice - Sunset - Lakes [1080p].mp4…' }))
    const sure = await screen.findByRole('alertdialog')
    await userEvent.click(within(sure).getByRole('button', { name: 'Move 1 to Trash' }))
    await vi.waitFor(() => expect(posted.decide).toEqual([{ id: 2, keep: 'old' }]))
  })

  it('keeps both under a new name, sending the fields', async () => {
    api()
    renderWithRouter(<ReviewCard item={parked()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Keep both…' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Keep both videos?' })
    const title = within(sure).getByRole('textbox', { name: 'Title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'Sunset Two')
    await within(sure).findByText(/Alice - Sunset Two - Lakes\.mp4/)
    await userEvent.click(within(sure).getByRole('button', { name: 'Keep both' }))
    await vi.waitFor(() =>
      expect(posted.decide).toEqual([
        { id: 2, keep: 'both', people: 'Alice', title: 'Sunset Two', collection: 'Lakes' },
      ]),
    )
  })

  it('will not keep both under a name the library already has, and says why', async () => {
    api(() => json(200, draft('Alice - Sunset - Lakes', { same_as: ['Alice - Sunset - Lakes [1080p]'] })))
    renderWithRouter(<ReviewCard item={parked()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Keep both…' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Keep both videos?' })
    await within(sure).findByText(/Already in the library as/)
    await userEvent.click(within(sure).getByRole('button', { name: 'Keep both' }))
    expect(await within(sure).findByText(/same video as one already in the library/)).toBeInTheDocument()
    expect(posted.decide).toBeUndefined()
  })

  it('has one decision when the library copy is gone', async () => {
    api()
    renderWithRouter(<ReviewCard item={parked({ library_copy: null })} />)
    expect(await screen.findByText("The library's copy isn't there any more.")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Put it in the library…' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Keep both/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Keep only/ })).not.toBeInTheDocument()
  })
})
