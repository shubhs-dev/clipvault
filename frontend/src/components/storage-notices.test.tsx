import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { endpoints } from '@/api/endpoints'
import { applyState } from '@/api/events'
import type { State } from '@/api/models'
import { copyFacts, pendingEdit, state, storage } from '@/test/fixtures'
import { renderWithClient, renderWithRouter } from '@/test/render'
import { DiskAwayNotice, StorageBanner } from './storage-notices'

async function apply(queryClient: ReturnType<typeof renderWithClient>['queryClient'], live: State) {
  await act(async () => {
    applyState(queryClient, live)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const conflicted = (over: Partial<State> = {}) =>
  state({
    storage: storage({
      mode: 'mac',
      conflict: {
        reason: "the disk's copy was changed since this Mac's last backup",
        mac: copyFacts({ videos: 12 }),
        disk: copyFacts({ videos: 9, writer: 'disk', writer_host: 'Laptop' }),
        found_at: 1,
      },
    }),
    ...over,
  })

describe('the conflict banner', () => {
  it('shows nothing while the copies agree', async () => {
    const { queryClient } = renderWithClient(<StorageBanner />)
    await apply(queryClient, state())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows both copies and keeps the one picked after a confirmation', async () => {
    const keep = vi.spyOn(endpoints, 'keepCopy').mockResolvedValue(storage({ mode: 'mac' }))
    const { queryClient } = renderWithClient(<StorageBanner />)
    await apply(queryClient, conflicted())
    const banner = screen.getByRole('alert')
    expect(banner).toHaveTextContent("the disk's copy was changed")
    expect(banner).toHaveTextContent('12 videos')
    expect(banner).toHaveTextContent('worked on directly on Laptop')
    const user = userEvent.setup()
    await user.click(within(banner).getByRole('button', { name: "Keep the disk's" }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent("This Mac's copy goes to the Trash")
    await user.click(within(dialog).getByRole('button', { name: "Keep the disk's" }))
    expect(keep).toHaveBeenCalledWith('disk', [])
  })

  it("lists the pending edits keeping the disk's copy loses, and confirms exactly those", async () => {
    const keep = vi.spyOn(endpoints, 'keepCopy').mockResolvedValue(storage({ mode: 'mac' }))
    vi.spyOn(endpoints.pending, 'list').mockResolvedValue([pendingEdit(4, 1), pendingEdit(5, 2)])
    const { queryClient } = renderWithClient(<StorageBanner />)
    await apply(queryClient, conflicted({ pending: { count: 2, revision: 9 } }))
    await userEvent.click(screen.getByRole('button', { name: "Keep the disk's" }))
    const dialog = await screen.findByRole('alertdialog')
    expect(await within(dialog).findByText('This drops 2 pending edits')).toBeInTheDocument()
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2)
    await userEvent.click(within(dialog).getByRole('button', { name: "Keep the disk's" }))
    expect(keep).toHaveBeenCalledWith('disk', [4, 5])
  })

  it('waits for the disk, and shows a pick under way', async () => {
    const { queryClient } = renderWithClient(<StorageBanner />)
    await apply(queryClient, conflicted({ library_disk: 'missing' }))
    expect(screen.getByRole('button', { name: "Keep this Mac's" })).toBeDisabled()
    await apply(queryClient, conflicted({ version: 2, storage: { ...conflicted().storage!, resolving: 'mac' } }))
    expect(screen.getByText(/Keeping this Mac's copy/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: "Keep this Mac's" })).not.toBeInTheDocument()
  })
})

describe('the disk-away notice', () => {
  const away = (over: Partial<State> = {}) =>
    state({ library_disk: 'missing', storage: storage({ mode: 'mac' }), ...over })

  it("says where downloads go, or that they wait and where it's set", async () => {
    const { queryClient } = renderWithRouter(<DiskAwayNotice page="downloads" />)
    await apply(queryClient, away({ download_folder: '/Users/me/Downloads/cv' }))
    expect(await screen.findByText(/New downloads go to \/Users\/me\/Downloads\/cv/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open Settings' })).not.toBeInTheDocument()
    await apply(queryClient, away({ version: 2 }))
    expect(screen.getByText(/Set a folder on this Mac in Settings/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Settings' })).toBeInTheDocument()
  })

  it('tells the Library what still works, and hides while the disk is there', async () => {
    const { queryClient, container } = renderWithRouter(<DiskAwayNotice page="library" />)
    await apply(queryClient, away())
    expect(await screen.findByText(/browse it from this Mac/)).toBeInTheDocument()
    await apply(queryClient, away({ version: 2, library_disk: 'present' }))
    expect(screen.queryByText(/browse it from this Mac/)).not.toBeInTheDocument()
    expect(container.querySelector('[data-slot=alert]')).toBeNull()
  })
})
