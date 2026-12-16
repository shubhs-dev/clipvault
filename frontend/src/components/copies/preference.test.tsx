import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keys } from '@/api/keys'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { CopyPreferenceField } from './preference'

afterEach(() => vi.unstubAllGlobals())

describe('the copy preference', () => {
  it('shows what the server holds and sends a change', async () => {
    resetPosted()
    stubApi({ 'POST /api/settings/copies': record('copies', () => json(200, { prefer: 'size' })) })
    const { queryClient } = renderWithClient(<CopyPreferenceField />)
    queryClient.setQueryData(keys.state, { copy_preference: 'quality' })
    expect(await screen.findByRole('radio', { name: /Best quality/ })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: /Smaller files/ }))
    await waitFor(() => expect(posted.copies).toEqual([{ prefer: 'size' }]))
    // The change comes back in the live state, for this page and every other open one.
    queryClient.setQueryData(keys.state, { copy_preference: 'size' })
    await waitFor(() => expect(screen.getByRole('radio', { name: /Smaller files/ })).toBeChecked())
  })
})
