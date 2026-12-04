import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { video } from '@/test/fixtures'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { VideoCard } from './video-card'

afterEach(() => vi.unstubAllGlobals())

describe('a video card’s right-click menu', () => {
  it('opens, selects, filters, and moves the video to the Trash after asking', async () => {
    resetPosted()
    stubApi({
      'GET /api/me': () => json(200, { logged_in: true, local: true }),
      'POST /api/library/trash': record('trash', () => json(200, { ok: true })),
    })
    const onOpen = vi.fn()
    const onSelect = vi.fn()
    const onFacet = vi.fn()
    renderWithClient(
      <ul>
        <VideoCard video={video(3)} onOpen={onOpen} onSelect={onSelect} selected={false} onFacet={onFacet} />
      </ul>,
    )
    const user = userEvent.setup()
    const card = screen.getByRole('listitem')
    const open = async () => {
      await user.pointer({ keys: '[MouseRight]', target: card })
      return screen.findByRole('menu')
    }

    await user.click(within(await open()).getByRole('menuitem', { name: 'Select' }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }), true)

    expect(await within(await open()).findByRole('menuitem', { name: 'Show in Finder' })).toBeInTheDocument()
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /Show Alice/ }))
    expect(onFacet).toHaveBeenCalledWith({ person: 'Alice' })

    await user.click(within(await open()).getByRole('menuitem', { name: 'Move to Trash…' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Move this video to the Trash?' })
    await user.click(within(sure).getByRole('button', { name: 'Move to Trash' }))
    await waitFor(() => expect(posted.trash).toEqual([{ id: 3 }]))
    expect(onOpen).not.toHaveBeenCalled()
  })
})
