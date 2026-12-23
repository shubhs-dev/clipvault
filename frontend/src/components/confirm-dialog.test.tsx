import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { pendingEdit } from '@/test/fixtures'
import { renderWithClient } from '@/test/render'
import { ConfirmDialog } from './confirm-dialog'

function setup(onConfirm: (drop: number[]) => Promise<unknown>) {
  renderWithClient(
    <ConfirmDialog
      trigger={<Button>Trash</Button>}
      title="Send to the Trash?"
      description="The file goes to the Trash."
      confirmLabel="Trash it"
      destructive
      onConfirm={onConfirm}
    >
      <p>Lakes/Alice - Day 1 - Lakes.mp4</p>
    </ConfirmDialog>,
  )
}

describe('ConfirmDialog', () => {
  it('shows the preview first and acts only on confirm', async () => {
    const onConfirm = vi.fn().mockResolvedValue({ ok: true })
    setup(onConfirm)
    await userEvent.click(screen.getByRole('button', { name: 'Trash' }))
    expect(await screen.findByRole('alertdialog', { name: 'Send to the Trash?' })).toBeInTheDocument()
    expect(screen.getByText('Lakes/Alice - Day 1 - Lakes.mp4')).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Trash it' }))
    expect(onConfirm).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('keeps the dialog open with the error when the action fails', async () => {
    setup(() => Promise.reject(new Error('the file is in use')))
    await userEvent.click(screen.getByRole('button', { name: 'Trash' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Trash it' }))
    expect(await screen.findByText('the file is in use')).toBeInTheDocument()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('confirms with Ctrl+Enter and cancels with Esc', async () => {
    const onConfirm = vi.fn().mockResolvedValue({ ok: true })
    setup(onConfirm)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Trash' }))
    await screen.findByRole('alertdialog')
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onConfirm).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Trash' }))
    await screen.findByRole('alertdialog')
    await user.keyboard('{Meta>}{Enter}{/Meta}')
    expect(onConfirm).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  const wouldDrop = (...edits: ReturnType<typeof pendingEdit>[]) =>
    new ApiError(409, 'This would drop pending edits', undefined, edits)

  it('shows the pending edits it would drop, and drops exactly those once confirmed', async () => {
    const onConfirm = vi
      .fn()
      .mockRejectedValueOnce(wouldDrop(pendingEdit(4, 1)))
      // One more was made meanwhile: asked about too.
      .mockRejectedValueOnce(wouldDrop(pendingEdit(4, 1), pendingEdit(5, 2, { kind: 'trash' })))
      .mockResolvedValue({ ok: true })
    setup(onConfirm)
    await userEvent.click(screen.getByRole('button', { name: 'Trash' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Trash it' }))
    expect(await screen.findByText('This drops a pending edit')).toBeInTheDocument()
    expect(screen.getByText('Rename to Bob - New Name - Lakes.mp4')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Drop it and continue' }))
    expect(await screen.findByText('This drops 2 pending edits')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Drop them and continue' }))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onConfirm.mock.calls.map(([drop]) => drop)).toEqual([[], [4], [4, 5]])
  })

  it('keeps the pending edit when told to, and asks afresh the next time', async () => {
    const onConfirm = vi.fn().mockRejectedValue(wouldDrop(pendingEdit(4, 1)))
    setup(onConfirm)
    await userEvent.click(screen.getByRole('button', { name: 'Trash' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Trash it' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Keep the pending edit' }))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onConfirm).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: 'Trash' }))
    expect(await screen.findByRole('button', { name: 'Trash it' })).toBeInTheDocument()
    expect(screen.queryByText('This drops a pending edit')).not.toBeInTheDocument()
  })
})
