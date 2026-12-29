import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mediaInfo, video } from '@/test/fixtures'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { CompareDialog } from './compare-dialog'

afterEach(() => vi.unstubAllGlobals())

const first = video(1, {
  filename: 'Alice - Sunset - Lakes [1080p].mp4',
  height: 1080,
  resolution: '1080p',
  size: 9_000_000,
})
const second = video(2, {
  filename: 'Alice - Sunset Again - Lakes.mp4',
  height: 720,
  resolution: '720p',
  size: 4_000_000,
})

function setup(same: boolean | null = true) {
  resetPosted()
  stubApi({
    'GET /api/library/compare': () =>
      json(200, {
        videos: [
          { ...first, media: mediaInfo() },
          { ...second, media: null },
        ],
        same_picture: same,
        fills: [null, null],
        judgement: { suggested: 1, why: 'Higher resolution', best: [['resolution'], []] },
      }),
    'POST /api/library/trash-many': record('trash', () =>
      json(200, { results: [{ id: 2, path: second.path, ok: true, error: '' }] }),
    ),
  })
  const onClose = vi.fn()
  const onTrashed = vi.fn()
  renderWithClient(<CompareDialog ids={[1, 2]} onClose={onClose} onTrashed={onTrashed} />)
  return { onClose, onTrashed }
}

describe('Compare two videos', () => {
  it('shows both side by side, with what the pictures say and what is better', async () => {
    setup(true)
    expect(await screen.findByText(/Their pictures match/)).toBeInTheDocument()
    const [one, two] = screen.getAllByRole('columnheader')
    expect(one).toHaveTextContent(`First${first.filename}Suggested`)
    expect(two).toHaveTextContent(`Second${second.filename}`)
    const cells = within(screen.getByRole('row', { name: /^Resolution/ })).getAllByRole('cell')
    expect(cells.map((c) => c.textContent)).toEqual(['1080p(better)', '720p'])
  })

  it('keeps one and trashes the other, after a confirm', async () => {
    const { onClose, onTrashed } = setup(null)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: `Keep only ${first.filename}…` }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText(second.filename)).toBeInTheDocument()
    // ⌘/Ctrl+Enter is the confirm's main button.
    await user.keyboard('{Control>}{Enter}{/Control}')
    await vi.waitFor(() => expect(posted.trash).toEqual([{ ids: [2], keep: 1 }]))
    expect(onTrashed).toHaveBeenCalledWith(2)
    expect(onClose).toHaveBeenCalled()
  })

  it('closes with Done (⌘/Ctrl+Enter) or Esc, trashing nothing', async () => {
    const { onClose } = setup(false)
    const user = userEvent.setup()
    expect(await screen.findByText(/Their pictures differ/)).toBeInTheDocument()
    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(onClose).toHaveBeenCalledTimes(1)
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(posted.trash).toBeUndefined()
  })
})
