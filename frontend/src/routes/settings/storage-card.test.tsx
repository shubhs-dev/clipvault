import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { endpoints } from '@/api/endpoints'
import { applyState } from '@/api/events'
import type { State } from '@/api/models'
import { copyFacts, state, storage } from '@/test/fixtures'
import { renderWithClient } from '@/test/render'
import { StorageCard } from './storage-card'

async function show(live: State) {
  const rendered = renderWithClient(<StorageCard />)
  await act(async () => {
    applyState(rendered.queryClient, live)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return rendered
}

const onMac = (over: Partial<State> = {}) =>
  state({
    storage: storage({
      mode: 'mac',
      database: '/Users/me/Library/clipvault/abc/clipvault.db',
      backed_up: 1_780_000_000,
    }),
    ...over,
  })

describe('where the library lives', () => {
  it('moves a disk-mode library to this Mac after a confirmation', async () => {
    const move = vi.spyOn(endpoints, 'setStorage').mockResolvedValue(storage({ mode: 'mac' }))
    await show(state())
    expect(screen.getByText("On the library's disk")).toBeInTheDocument()
    expect(screen.queryByLabelText('While the disk is away, download to')).not.toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Keep it on this Mac' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(move).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Keep on this Mac' }))
    expect(move).toHaveBeenCalledWith('mac', expect.anything())
  })

  it('shows a Mac-mode library, its backup and its download folder', async () => {
    const save = vi
      .spyOn(endpoints, 'setDownloadFolder')
      .mockResolvedValue({ download_folder: '/Users/me/Downloads/clipvault' })
    await show(onMac())
    expect(screen.getByText('On this Mac')).toBeInTheDocument()
    expect(screen.getByText(/Backed up to the disk at/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Move it back to the disk' })).toBeEnabled()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('While the disk is away, download to'), '~/Downloads/clipvault')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(save).toHaveBeenCalledWith('~/Downloads/clipvault', expect.anything())
  })

  it('clears the download folder', async () => {
    const save = vi.spyOn(endpoints, 'setDownloadFolder').mockResolvedValue({ download_folder: null })
    await show(onMac({ download_folder: '/Users/me/Downloads/clipvault' }))
    expect(screen.getByLabelText('While the disk is away, download to')).toHaveValue('/Users/me/Downloads/clipvault')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Clear' }))
    expect(save).toHaveBeenCalledWith(null, expect.anything())
  })

  it("says why the database can't move: the disk away, or a conflict", async () => {
    const { queryClient } = await show(onMac({ library_disk: 'missing' }))
    expect(screen.getByRole('button', { name: 'Move it back to the disk' })).toBeDisabled()
    expect(screen.getByText(/isn't connected. Moving the database needs it/)).toBeInTheDocument()
    await act(async () => {
      applyState(
        queryClient,
        onMac({
          version: 2,
          storage: storage({
            mode: 'mac',
            conflict: { reason: 'the disk was used elsewhere', mac: copyFacts(), disk: copyFacts(), found_at: 1 },
          }),
        }),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByText(/Settle which copy/)).toBeInTheDocument()
  })

  it('shows a move under way, and a failed backup', async () => {
    await show(onMac({ storage: storage({ mode: 'mac', switching: 'disk', backup_error: 'Backing up failed: full' }) }))
    expect(screen.getByText(/Moving the database to its disk/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Move it back to the disk' })).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Backing up failed: full')
  })
})
