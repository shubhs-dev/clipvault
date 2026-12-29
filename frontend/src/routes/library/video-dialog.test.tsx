import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detail, draft, mediaInfo, pendingEdit } from '@/test/fixtures'
import { peopleShown } from '@/test/people'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { VideoDialog } from './video-dialog'

afterEach(() => vi.unstubAllGlobals())

function api(local: boolean, extra: Parameters<typeof stubApi>[0] = {}) {
  resetPosted()
  return stubApi({
    'GET /api/me': () => json(200, { logged_in: true, local }),
    'GET /api/library/video': () => json(200, detail(7)),
    'GET /api/library/media': () => json(200, { media: null }),
    'POST /api/name/fields': () => json(200, draft('Alice - Clip 7 - Lakes')),
    'GET /api/suggest': () => json(200, { suggestions: [] }),
    ...extra,
  })
}

describe('the video dialog', () => {
  it('opens and reveals the file on the Mac itself', async () => {
    api(true, {
      'POST /api/library/open': record('open', () => json(200, { ok: true })),
    })
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open' }))
    expect(screen.getByRole('button', { name: 'Show in Finder' })).toBeInTheDocument()
    expect(screen.queryByText('Download', { selector: 'a' })).not.toBeInTheDocument()
    await vi.waitFor(() => expect(posted.open).toEqual([{ id: 7 }]))
  })

  it('offers Download, by id, from any other device, and neither Open nor Show in Finder', async () => {
    api(false)
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    const download = await screen.findByText('Download', { selector: 'a' })
    expect(new URL(download.getAttribute('href')!, 'http://x').search).toBe('?id=7')
    expect(new URL(download.getAttribute('href')!, 'http://x').pathname).toBe('/api/library/download')
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show in Finder' })).not.toBeInTheDocument()
  })

  it('asks before trashing, then trashes by id and closes', async () => {
    const onClose = vi.fn()
    api(true, {
      'POST /api/library/trash': record('trash', () => json(200, { ok: true })),
    })
    renderWithClient(<VideoDialog id={7} onClose={onClose} onFacet={vi.fn()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Move to Trash…' }))
    const sure = await screen.findByRole('alertdialog', {
      name: 'Move this video to the Trash?',
    })
    expect(posted.trash).toBeUndefined()
    await userEvent.click(within(sure).getByRole('button', { name: 'Move to Trash' }))
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(posted.trash).toEqual([{ id: 7 }])
  })

  it('renames with the name form, keeping the tags, and previews the new name first', async () => {
    api(true, {
      'POST /api/name/fields': async (r) => {
        const body = (await r.json()) as { title: string }
        ;(posted.fields ??= []).push(body)
        return json(200, draft(`Alice - ${body.title} - Lakes`))
      },
      'POST /api/library/rename': record('rename', () => json(200, { ...detail(7), folder: 'Lakes' })),
    })
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    const save = await screen.findByRole('button', { name: 'Rename' })
    await vi.waitFor(() => expect(save).toBeDisabled()) // the name hasn't changed
    const title = screen.getByRole('textbox', { name: 'Title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'Sunset')
    expect(await screen.findByText('Alice - Sunset - Lakes [1080p].mp4')).toBeInTheDocument()
    await vi.waitFor(() => expect(save).toBeEnabled())
    await userEvent.click(save)
    await vi.waitFor(() =>
      expect(posted.rename).toEqual([{ id: 7, people: 'Alice', title: 'Sunset', collection: 'Lakes' }]),
    )
    // The preview asked the server with fill_unknown and the video's own path.
    expect(posted.fields?.at(-1)).toMatchObject({
      fill_unknown: true,
      path: detail(7).path,
    })
  })

  it('asks before a rename drops a pending edit, and sends nothing more when told to keep it', async () => {
    let answers = 0
    api(true, {
      'POST /api/name/fields': async (r) => {
        const { title } = (await r.json()) as { title: string }
        return json(200, draft(`Alice - ${title} - Lakes`))
      },
      'POST /api/library/rename': record('rename', () =>
        ++answers < 3
          ? json(409, { error: 'This would drop a pending edit', pending: [pendingEdit(4, 7, { kind: 'trash' })] })
          : json(200, { ...detail(7), queued: true }),
      ),
    })
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    const title = await screen.findByRole('textbox', { name: 'Title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'Sunset')
    const save = screen.getByRole('button', { name: 'Rename' })
    await vi.waitFor(() => expect(save).toBeEnabled())
    await userEvent.click(save)
    let sure = await screen.findByRole('alertdialog', { name: 'Rename it anyway?' })
    expect(within(sure).getByText('Move to the Trash')).toBeInTheDocument()
    await userEvent.click(within(sure).getByRole('button', { name: 'Keep the pending edit' }))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(posted.rename).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    sure = await screen.findByRole('alertdialog', { name: 'Rename it anyway?' })
    await userEvent.click(within(sure).getByRole('button', { name: 'Drop it and rename' }))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(posted.rename?.at(-1)).toMatchObject({ title: 'Sunset', drop: [4] })
  })

  it('shows the filename as the title, with the facts and actions beside the rename form', async () => {
    api(true)
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', {
      name: detail(7).filename,
    })
    const form = within(dialog).getByRole('form', { name: 'Rename' })
    expect(within(dialog).getByText('Folder')).toBeInTheDocument()
    expect(form.contains(await within(dialog).findByRole('button', { name: 'Open' }))).toBe(false)
  })

  it('turns a person, the collection, the resolution or a tag into a filter', async () => {
    api(true, {
      'GET /api/library/video': () => json(200, detail(7, { people: ['Alice', 'Bob'], tags: ['Restored'] })),
    })
    const onFacet = vi.fn()
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={onFacet} />)
    for (const name of ['Bob', 'Lakes', '1080p', 'Restored'])
      await userEvent.click(await screen.findByRole('button', { name }))
    expect(onFacet.mock.calls).toEqual([
      [{ person: 'Bob' }],
      [{ collection: 'Lakes' }],
      [{ resolution: '1080p' }],
      [{ tag: 'Restored' }],
    ])
  })

  it('links to where it was downloaded from, and adds what the file says', async () => {
    api(true, {
      'GET /api/library/video': () => json(200, detail(7, { link: 'https://example.com/clip/7' })),
      'GET /api/library/media': () => json(200, { media: mediaInfo() }),
    })
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    const link = await screen.findByRole('link', { name: 'https://example.com/clip/7' })
    expect(link).toHaveAttribute('href', 'https://example.com/clip/7')
    expect(await screen.findByText('29.97 fps')).toBeInTheDocument()
    expect(screen.getByText('4.0 Mb/s')).toBeInTheDocument()
    expect(screen.getByText('H.264 High')).toBeInTheDocument()
    expect(screen.getByText('AAC stereo 128 kb/s (eng)')).toBeInTheDocument()
  })

  it('never makes a link of anything but a web address', async () => {
    api(true, { 'GET /api/library/video': () => json(200, detail(7, { link: 'javascript:alert(1)' })) })
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    await screen.findByText('Folder')
    expect(screen.queryByText('Link')).not.toBeInTheDocument()
  })

  it('is a bottom drawer on a phone, with the same actions', async () => {
    const phone = (query: string) =>
      ({
        matches: query === '(max-width: 767px)',
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList
    vi.stubGlobal('matchMedia', phone)
    api(true)
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: detail(7).filename })
    expect(dialog).toHaveAttribute('data-slot', 'drawer-popup')
    expect(within(dialog).getByRole('button', { name: 'Rename' })).toBeInTheDocument()
    expect(await within(dialog).findByRole('button', { name: 'Open' })).toBeInTheDocument()
  })
})

describe("renaming, with the add form's naming", () => {
  it("offers to ignore a person the library doesn't know, taking them out of People and the Title", async () => {
    api(true, {
      'POST /api/name/fields': async (r) => {
        const body = (await r.json()) as { people: string; title: string }
        const people = body.people.split(', ').filter(Boolean)
        return json(
          200,
          draft(`${body.people} - ${body.title} - Lakes`, {
            people: people.map((text) => ({ text, match: text === 'Alice' ? 'exact' : 'new', suggestion: '' })),
            title: body.title,
          }),
        )
      },
      'POST /api/settings/naming/skip': record('skip', () => json(200, { ok: true, title: 'Clip 7' })),
    })
    renderWithClient(<VideoDialog id={7} onClose={vi.fn()} onFacet={vi.fn()} />)
    const people = await screen.findByLabelText('People')
    await userEvent.type(people, 'TrailTV')
    expect(peopleShown()).toBe('Alice, TrailTV')
    await userEvent.tab()
    await userEvent.click(await screen.findByRole('button', { name: 'Ignore TrailTV' }))
    expect(peopleShown()).toBe('Alice')
    await vi.waitFor(() => expect(posted.skip).toEqual([{ text: 'TrailTV', title: 'Clip 7' }]))
    expect(screen.queryByRole('button', { name: 'Ignore Alice' })).not.toBeInTheDocument()
  })
})
