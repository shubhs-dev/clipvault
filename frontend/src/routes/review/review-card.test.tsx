import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReviewItem } from '@/api/models'
import { draft, mediaInfo, video } from '@/test/fixtures'
import { json, posted, record, renderWithRouter, resetPosted, stubApi } from '@/test/render'
import { ReviewCard } from './review-card'

afterEach(() => vi.unstubAllGlobals())

const copy = video(1, { filename: 'Alice - Sunset - Lakes [1080p].mp4', height: 1080, size: 9_000_000 })
const parked = (over: Partial<ReviewItem> = {}): ReviewItem => ({
  ...video(2, { filename: 'Alice - Sunset - Lakes.mp4', title: 'Sunset', height: 480, resolution: '480p', size: 2_000_000, status: 'review', reason: 'downgrade', tags: [] }),
  library_copy: copy, judgement: null, ...over,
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
  it('shows the parked file beside its library copy, with why and what is better', async () => {
    api()
    renderWithRouter(<ReviewCard item={parked()} />)
    expect(await screen.findByText("Lower resolution than the library's copy")).toBeInTheDocument()
    const waiting = screen.getByRole('region', { name: 'Waiting in review' })
    const library = screen.getByRole('region', { name: 'In the library' })
    expect(within(waiting).getByText('Alice - Sunset - Lakes.mp4')).toBeInTheDocument()
    expect(within(library).getByText('Alice - Sunset - Lakes [1080p].mp4')).toBeInTheDocument()
    // The library copy is the higher resolution; the parked file is the smaller.
    expect(within(library).getByText('(better)', { exact: false }).closest('dd')).toHaveTextContent('1080p')
    expect(within(waiting).getByText('(better)', { exact: false }).closest('dd')).toHaveTextContent('1.9 MB')
  })

  it('shows what ffprobe read from each file, with the audio tracks a line each', async () => {
    api()
    const stereo = { codec: 'AAC', channels: 2, layout: 'stereo', bitrate: 128_000, language: 'eng' }
    const surround = { codec: 'AC-3', channels: 6, layout: '5.1(side)', bitrate: 384_000, language: '' }
    renderWithRouter(
      <ReviewCard
        item={parked({
          media: mediaInfo({ video_codec: 'HEVC', video_profile: 'Main 10', container: 'MKV', fps: 60, audio: [stereo, surround] }),
          library_copy: { ...copy, media: mediaInfo() },
        })}
      />,
    )
    const waiting = await screen.findByRole('region', { name: 'Waiting in review' })
    const library = screen.getByRole('region', { name: 'In the library' })
    expect(within(waiting).getByText('HEVC Main 10')).toBeInTheDocument()
    expect(within(library).getByText('H.264 High')).toBeInTheDocument()
    expect(within(waiting).getByText(/^2 tracks:/).textContent).toContain('AAC stereo 128 kb/s (eng)\nAC-3 5.1 384 kb/s')
    const marked = within(waiting).getAllByText('(better)', { exact: false }).map((el) => el.closest('dd')?.textContent)
    expect(marked).toEqual(expect.arrayContaining([expect.stringContaining('60 fps'), expect.stringContaining('2 tracks')]))
  })

  it("keeps this one only after a confirmation that names what is trashed", async () => {
    api()
    renderWithRouter(<ReviewCard item={parked()} />)
    await userEvent.click(await screen.findByRole('button', { name: "Keep this one, trash the library's…" }))
    const sure = await screen.findByRole('alertdialog', { name: "Keep this one and trash the library's?" })
    expect(within(sure).getByText('Alice - Sunset - Lakes [1080p].mp4')).toBeInTheDocument()
    expect(posted.decide).toBeUndefined()
    await userEvent.click(within(sure).getByRole('button', { name: 'Keep this one' }))
    await vi.waitFor(() => expect(posted.decide).toEqual([{ id: 2, keep: 'new' }]))
  })

  it("keeps the library's copy by confirming too", async () => {
    api()
    renderWithRouter(<ReviewCard item={parked()} />)
    await userEvent.click(await screen.findByRole('button', { name: "Keep the library's, trash this one…" }))
    const sure = await screen.findByRole('alertdialog')
    await userEvent.click(within(sure).getByRole('button', { name: 'Trash this one' }))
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
      expect(posted.decide).toEqual([{ id: 2, keep: 'both', people: 'Alice', title: 'Sunset Two', collection: 'Lakes' }]),
    )
  })

  it("will not keep both under a name the library already has, and says why", async () => {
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
    expect(await screen.findByText('Not in the library any more.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Put it in the library…' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Keep both/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /trash this one/ })).not.toBeInTheDocument()
  })
})
