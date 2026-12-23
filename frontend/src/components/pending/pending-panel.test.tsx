import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { endpoints } from '@/api/endpoints'
import { applyState } from '@/api/events'
import type { PendingEdit, State } from '@/api/models'
import { copyFacts, pendingEdit, state, storage, video } from '@/test/fixtures'
import { renderWithClient } from '@/test/render'
import { PendingBadge } from './pending-badge'
import { PendingPanel } from './pending-panel'

let list: PendingEdit[]
beforeEach(() => {
  list = [pendingEdit(4, 1), pendingEdit(5, 2, { kind: 'trash', error: 'it has changed' })]
  vi.spyOn(endpoints.pending, 'list').mockImplementation(async () => list)
})

const live = (revision: number, over: Partial<State> = {}) =>
  state({
    version: revision,
    storage: storage({ mode: 'mac' }),
    pending: { count: list.length, revision },
    ...over,
  })

async function show(first: State) {
  const { queryClient } = renderWithClient(
    <>
      <PendingPanel />
      <span data-testid="one">
        <PendingBadge video={video(1)} />
      </span>
      <span data-testid="three">
        <PendingBadge video={video(3)} />
      </span>
    </>,
  )
  const apply = (s: State) => act(async () => applyState(queryClient, s))
  await apply(first)
  return apply
}

describe('the pending edits', () => {
  it('are listed with what each does and why one failed, and badge their videos', async () => {
    await show(live(1))
    const panel = await screen.findByRole('region', { name: 'Pending edits' })
    const [rename, trash] = within(panel).getAllByRole('listitem')
    expect(rename).toHaveTextContent('Rename to Bob - New Name - Lakes.mp4')
    expect(trash).toHaveTextContent("Couldn't apply it: it has changed")
    expect(screen.getByTestId('one')).toHaveTextContent('Rename pending')
    expect(screen.getByTestId('three')).toBeEmptyDOMElement()
  })

  it('wait for the disk, then for a click', async () => {
    const run = vi.spyOn(endpoints.pending, 'apply').mockResolvedValue({ applied: 1, failed: 1 })
    const said = vi.spyOn(toast, 'error')
    const apply = await show(live(1, { library_disk: 'missing' }))
    expect(await screen.findByRole('button', { name: 'Apply' })).toBeDisabled()
    expect(screen.getByText(/disk isn't connected/)).toBeInTheDocument()
    await apply(live(2))
    expect(run).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(run).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringMatching(/Applied 1; 1 couldn't be/)))
  })

  it("can't be applied while the database's copies disagree", async () => {
    const conflict = { reason: 'x', mac: copyFacts(), disk: copyFacts(), found_at: 1 }
    await show(live(1, { storage: storage({ mode: 'mac', conflict }) }))
    expect(await screen.findByRole('button', { name: 'Apply' })).toBeDisabled()
  })

  it('come off one by one, and the panel goes with the last', async () => {
    const remove = vi.spyOn(endpoints.pending, 'remove').mockResolvedValue({ ok: true })
    const apply = await show(live(1))
    await userEvent.click(
      await screen.findByRole('button', { name: `Remove the pending edit of ${video(1).filename}` }),
    )
    expect(remove.mock.calls[0]?.[0]).toBe(4)
    list = []
    await apply(live(2))
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Pending edits' })).not.toBeInTheDocument())
    expect(screen.getByTestId('one')).toBeEmptyDOMElement()
  })
})
