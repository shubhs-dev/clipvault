import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { State } from '@/api/models'
import { createQueryClient } from '@/lib/query-client'
import { json, posted, record, resetPosted, stubApi } from '@/test/render'
import { SpeedLimit } from './speed-limit'
import { paceLine } from './state'

const state = (pace: Partial<State['pace']> = {}): State => ({
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null,
  review_count: 0,
  index: null,
  pace: { count: 3, ceiling: 4, mode: 'auto', speed: 18_240_000, limit_mbps: null, ...pace },
})

const OUT = { limit_mbps: 5, restarted: 2, requeued: 0 }

function renderControl(initial: State = state()) {
  const queryClient = createQueryClient()
  act(() => applyState(queryClient, initial))
  render(
    <QueryClientProvider client={queryClient}>
      <SpeedLimit />
    </QueryClientProvider>,
  )
  return { queryClient }
}

beforeEach(resetPosted)
afterEach(() => vi.unstubAllGlobals())

describe('paceLine', () => {
  it('shows the count, auto mode and total speed in decimal MB/s', () => {
    expect(paceLine(state().pace)).toBe('3 at once · auto · 18.2 MB/s total')
    expect(paceLine(state({ speed: 0 }).pace)).toBe('3 at once · auto · 0.0 MB/s total')
  })
  it('shows the cap when limited', () => {
    expect(paceLine(state({ count: 2, mode: 'limited', limit_mbps: 5 }).pace)).toBe('2 at once · limited to 5 MB/s')
    expect(paceLine(state({ count: 1, mode: 'limited', limit_mbps: 2.5 }).pace)).toBe('1 at once · limited to 2.5 MB/s')
  })
})

describe('the speed limit control', () => {
  it('shows the status line and follows the state stream', async () => {
    const { queryClient } = renderControl()
    expect(screen.getByTestId('pace-line')).toHaveTextContent('3 at once · auto · 18.2 MB/s total')
    expect(screen.getByRole('combobox', { name: 'Speed limit' })).toHaveTextContent('No limit')

    act(() => applyState(queryClient, state({ count: 2, mode: 'limited', limit_mbps: 5 })))
    await waitFor(() => expect(screen.getByTestId('pace-line')).toHaveTextContent('2 at once · limited to 5 MB/s'))
    expect(screen.getByRole('combobox', { name: 'Speed limit' })).toHaveTextContent('5 MB/s')
  })

  it('posts a preset', async () => {
    stubApi({ 'POST /api/downloads/limit': record('limit', () => json(200, OUT)) })
    const user = userEvent.setup()
    renderControl()
    await user.click(screen.getByRole('combobox', { name: 'Speed limit' }))
    await user.click(await screen.findByRole('option', { name: '5 MB/s' }))
    await waitFor(() => expect(posted.limit).toEqual([{ limit_mbps: 5 }]))
  })

  it('clears the limit with No limit', async () => {
    stubApi({ 'POST /api/downloads/limit': record('limit', () => json(200, { ...OUT, limit_mbps: null })) })
    const user = userEvent.setup()
    renderControl(state({ count: 2, mode: 'limited', limit_mbps: 5 }))
    await user.click(screen.getByRole('combobox', { name: 'Speed limit' }))
    await user.click(await screen.findByRole('option', { name: 'No limit' }))
    await waitFor(() => expect(posted.limit).toEqual([{ limit_mbps: null }]))
  })

  it('posts a custom value, and shows an error for an invalid one', async () => {
    stubApi({ 'POST /api/downloads/limit': record('limit', () => json(200, { ...OUT, limit_mbps: 3.5 })) })
    const user = userEvent.setup()
    renderControl()
    await user.click(screen.getByRole('combobox', { name: 'Speed limit' }))
    await user.click(await screen.findByRole('option', { name: 'Custom…' }))
    const input = screen.getByRole('spinbutton', { name: 'Custom speed limit in MB/s' })
    await user.click(screen.getByRole('button', { name: 'Set' }))
    expect(await screen.findByText('Enter a speed above 0 MB/s.')).toBeInTheDocument()
    await user.type(input, '0')
    await user.click(screen.getByRole('button', { name: 'Set' }))
    expect(await screen.findByText('Enter a speed above 0 MB/s.')).toBeInTheDocument()
    expect(posted.limit).toBeUndefined()
    await user.clear(input)
    await user.type(input, '3.5')
    await user.click(screen.getByRole('button', { name: 'Set' }))
    await waitFor(() => expect(posted.limit).toEqual([{ limit_mbps: 3.5 }]))
  })

  it("shows a custom cap already set in the custom field's place", () => {
    renderControl(state({ count: 1, mode: 'limited', limit_mbps: 3.5 }))
    expect(screen.getByRole('combobox', { name: 'Speed limit' })).toHaveTextContent('Custom…')
  })

  it("toasts the server's message when it refuses", async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    stubApi({ 'POST /api/downloads/limit': () => json(409, { error: 'Downloads are restarting' }) })
    const user = userEvent.setup()
    renderControl()
    await user.click(screen.getByRole('combobox', { name: 'Speed limit' }))
    await user.click(await screen.findByRole('option', { name: '2 MB/s' }))
    await waitFor(() => expect(error).toHaveBeenCalledWith('Downloads are restarting'))
    error.mockRestore()
  })
})
