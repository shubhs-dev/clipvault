import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DuplicateSet, DuplicatesOut } from '@/api/models'
import { Toaster } from '@/components/ui/sonner'
import { mediaInfo, video } from '@/test/fixtures'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { DuplicatesView } from './duplicates'

const copies = [
  video(1, { title: 'Day 1', filename: 'one.mp4', resolution: '1080p', size: 3_000_000 }),
  video(2, { title: 'Day 1', filename: 'two.mp4', resolution: '720p', size: 2_000_000 }),
  video(3, { title: 'Day 1', filename: 'three.mp4', resolution: '480p', size: 1_000_000 }),
]
const three: DuplicateSet = {
  ids: [1, 2, 3],
  why: 'name',
  why_text: 'same name',
  videos: copies,
  frees: 3_000_000,
  fills: [null, null, null],
  judgement: { suggested: 1, why: 'Higher resolution', best: [['resolution'], [], []] },
}
const differing: DuplicateSet = {
  ids: [8, 9],
  why: 'name, different picture',
  why_text: 'same name, but the pictures differ',
  frees: 0,
  fills: [null, null],
  videos: [video(8, { title: 'Ridge', filename: 'eight.mp4' }), video(9, { title: 'Ridge', filename: 'nine.mp4' })],
  judgement: { suggested: null, why: 'Their pictures differ: they may be different videos', best: [[], []] },
}

let sets: DuplicateSet[]
let asked: string[]
let trashed: () => Response
beforeEach(() => {
  resetPosted()
  sets = [three]
  asked = []
  trashed = () => json(200, { results: [2, 3].map((id) => ({ id, path: `${id}`, ok: true, error: '' })) })
  stubApi({
    'GET /api/library/duplicates': (request) => {
      const q = new URL(request.url).searchParams
      asked.push(`${q.get('q') ?? ''}|${q.get('sort')}|${q.get('offset')}`)
      const answer: DuplicatesOut = {
        total: sets.length,
        frees: sets.reduce((sum, s) => sum + s.frees, 0),
        offset: 0,
        sort: 'space',
        sets,
      }
      return json(200, answer)
    },
    'GET /api/library/compare': () => json(404, { error: 'gone' }),
    'POST /api/library/trash-many': record('trash', () => trashed()),
    'POST /api/library/duplicates/dismiss': record('dismiss', () => json(200, { ok: true })),
    'POST /api/library/duplicates/restore': record('restore', () => json(200, { ok: true })),
  })
})
afterEach(() => vi.unstubAllGlobals())

const view = (over: { q?: string } = {}) =>
  renderWithClient(
    <>
      <DuplicatesView q={over.q} sort="space" onSort={vi.fn()} onOpen={vi.fn()} />
      <Toaster />
    </>,
  )

describe('the Duplicates view', () => {
  it('shows a set with the copy to keep, why, and the space the others take', async () => {
    view()
    const card = await screen.findByRole('region', { name: 'Day 1' })
    expect(within(card).getAllByRole('columnheader')).toHaveLength(3)
    expect(within(card).getByRole('columnheader', { name: /one\.mp4/ })).toHaveTextContent(
      'SuggestedHigher resolution.',
    )
    expect(within(card).getByText('Frees 2.9 MB')).toBeInTheDocument()
    expect(screen.getByText('1 set of copies · keeping one of each frees 2.9 MB')).toBeInTheDocument()
    expect(asked).toEqual(['|space|0'])
  })

  it('opens the same confirm from the keyboard, and trashes nothing by itself', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    view()
    await screen.findByRole('region', { name: 'Day 1' })
    await userEvent.keyboard('j2')
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('button', { name: 'Move 2 to Trash' })).toBeInTheDocument()
    expect(within(dialog).getAllByRole('listitem')[0]).toHaveTextContent('Keepstwo.mp4')
    await userEvent.keyboard('1b{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(posted).toEqual({})
  })

  it('keeps one copy after one confirm that lists every file that goes', async () => {
    view()
    await userEvent.click(await screen.findByRole('button', { name: 'Keep only one.mp4…' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Keep this one and trash the other 2?' })
    expect(
      within(sure)
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual(['Keepsone.mp4', 'Trashestwo.mp4', 'Trashesthree.mp4'])
    expect(posted.trash).toBeUndefined()
    await userEvent.click(within(sure).getByRole('button', { name: 'Move 2 to Trash' }))
    await waitFor(() => expect(posted.trash).toEqual([{ ids: [2, 3], keep: 1 }]))
    expect(await screen.findByText('Moved 2 videos to the Trash')).toBeInTheDocument()
  })

  it("offers to complete the kept copy's name, ticked, and leaves it alone when unticked", async () => {
    const fill = { people: 'Alice', title: 'Day 1', collection: 'Lakes', filename: 'Alice - Day 1 - Lakes.mp4' }
    sets = [{ ...three, fills: [fill, null, null] }]
    trashed = () =>
      json(200, {
        results: [2, 3].map((id) => ({ id, path: `${id}`, ok: true, error: '', queued: false })),
        renamed: fill.filename,
        rename_error: '',
      })
    view()
    await userEvent.click(await screen.findByRole('button', { name: 'Keep only one.mp4…' }))
    const box = await screen.findByRole('checkbox', { name: 'Complete its name from the other 2' })
    expect(box).toBeChecked()
    expect(screen.getByText(/The one you keep is then renamed/)).toBeInTheDocument()
    expect(screen.getByText(fill.filename)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Move 2 to Trash' }))
    const { filename: _, ...rename } = fill
    await waitFor(() => expect(posted.trash).toEqual([{ ids: [2, 3], keep: 1, rename }]))
    expect(await screen.findByText(`Kept as ${fill.filename}`)).toBeInTheDocument()

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Keep only one.mp4…' }))
    await userEvent.click(await screen.findByRole('checkbox'))
    expect(screen.getByText(/The one you keep stays where it is/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Move 2 to Trash' }))
    await waitFor(() => expect(posted.trash?.at(-1)).toEqual({ ids: [2, 3], keep: 1 }))
  })

  it('has nothing to tick when the others add nothing', async () => {
    view()
    await userEvent.click(await screen.findByRole('button', { name: 'Keep only one.mp4…' }))
    await screen.findByRole('alertdialog')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('says which files stayed and why, and keeps the dialog open when none went', async () => {
    trashed = () =>
      json(200, {
        results: [
          { id: 2, path: '2', ok: true, error: '' },
          { id: 3, path: '3', ok: false, error: 'being encoded' },
        ],
      })
    view()
    await userEvent.click(await screen.findByRole('button', { name: 'Keep only one.mp4…' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Move 2 to Trash' }))
    expect(await screen.findByText(/1 stayed: three\.mp4: being encoded/)).toBeInTheDocument()

    trashed = () => json(409, { error: "the copy to keep isn't there any more" })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Keep only one.mp4…' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Move 2 to Trash' }))
    expect(
      await within(await screen.findByRole('alertdialog')).findByText(/copy to keep isn't there/),
    ).toBeInTheDocument()
  })

  it('keeps all of a set, with a way back', async () => {
    view()
    await userEvent.click(await screen.findByRole('button', { name: 'Keep all 3' }))
    await waitFor(() => expect(posted.dismiss).toEqual([{ ids: [1, 2, 3] }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(posted.restore).toEqual([{ ids: [1, 2, 3] }]))
  })

  it('warns before trashing one of two videos whose pictures differ', async () => {
    sets = [differing]
    view()
    const card = await screen.findByRole('region', { name: 'Ridge' })
    expect(within(card).queryByText(/^Frees/)).not.toBeInTheDocument()
    expect(within(card).queryByText('Suggested')).not.toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Keep only eight.mp4…' }))
    expect(await screen.findByText(/may be different videos, not copies/)).toBeInTheDocument()
  })

  it("goes by ffprobe's facts once it has them", async () => {
    const probed = copies.slice(0, 2).map((v) => ({ ...v, media: mediaInfo() }))
    sets = [{ ...three, ids: [1, 2], videos: copies.slice(0, 2) }]
    stubApi({
      'GET /api/library/duplicates': () => json(200, { total: 1, frees: 2_000_000, offset: 0, sort: 'space', sets }),
      'GET /api/library/compare': (request) => {
        expect(new URL(request.url).searchParams.getAll('id')).toEqual(['1', '2'])
        return json(200, {
          videos: probed,
          same_picture: true,
          fills: [null, null],
          judgement: { suggested: 2, why: 'Higher frame rate', best: [[], ['frame_rate']] },
        })
      },
    })
    view()
    expect(await screen.findByText(/Higher frame rate\./)).toBeInTheDocument()
    expect(screen.getByText('Frees 2.9 MB')).toBeInTheDocument()
  })

  it('tells an empty library from a search that finds nothing', async () => {
    sets = []
    const first = view()
    expect(await screen.findByText('No duplicates')).toBeInTheDocument()
    first.unmount()
    view({ q: 'zzz' })
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument()
  })
})
