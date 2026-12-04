import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { DownloadRow, State } from '@/api/models'
import { createQueryClient } from '@/lib/query-client'
import { Queue } from './queue'

const row = (id: number, status: DownloadRow['status'], percent = 0): DownloadRow => ({
  id, url: `https://devtube.example/${id}`, name: `Clip ${id}`, page_title: '', status, error: '', file: '',
  library_path: '', added_at: '', fetching: false, percent, speed: '1MiB/s', eta: '00:10',
})

const state = (downloads: DownloadRow[]): State => ({
  version: 1, mode: 'library', library: '/lib', library_name: 'lib', target: '/lib', downloads,
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null, review_count: 0, index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
})

/** One event-stream message, and the cache notifications it schedules. */
async function update(qc: ReturnType<typeof createQueryClient>, next: State) {
  await act(async () => {
    applyState(qc, next)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('Queue under live updates', () => {
  it("keeps each row's buttons as the same elements while its progress changes", async () => {
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(1, 'downloading', 10), row(2, 'queued')])))
    render(
      <QueryClientProvider client={qc}>
        <Queue onName={vi.fn()} onReAdd={vi.fn()} />
      </QueryClientProvider>,
    )
    const first = screen.getByTestId('download-1')
    const cancel = within(first).getByRole('button', { name: 'Cancel' })
    const otherCancel = within(screen.getByTestId('download-2')).getByRole('button', { name: 'Cancel' })

    await update(qc, state([row(1, 'downloading', 55), row(2, 'downloading', 5)]))
    expect(within(first).getByText(/55\.0%/)).toBeInTheDocument()
    expect(screen.getByTestId('download-1')).toBe(first)
    expect(within(first).getByRole('button', { name: 'Cancel' })).toBe(cancel)
    expect(within(screen.getByTestId('download-2')).getByRole('button', { name: 'Cancel' })).toBe(otherCancel)

    // A status change does change the actions.
    await update(qc, state([row(1, 'failed'), row(2, 'downloading', 6)]))
    const failed = within(screen.getByRole('region', { name: 'Failed' })).getByTestId('download-1')
    expect(within(failed).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(within(failed).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('offers Name on a row waiting for one, with its latest data', async () => {
    const qc = createQueryClient()
    const onName = vi.fn()
    act(() => applyState(qc, state([{ ...row(3, 'naming'), page_title: 'Fetched - Title' }])))
    render(
      <QueryClientProvider client={qc}>
        <Queue onName={onName} onReAdd={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.getByText('Fetched - Title')).toBeInTheDocument()
    act(() => screen.getByRole('button', { name: 'Name' }).click())
    expect(onName).toHaveBeenCalledWith(expect.objectContaining({ id: 3, page_title: 'Fetched - Title' }))
  })

  it.each(['failed', 'cancelled'] as const)('offers Edit and re-add next to Retry on a %s row', async (status) => {
    const qc = createQueryClient()
    const onReAdd = vi.fn()
    act(() => applyState(qc, state([row(4, status)])))
    render(
      <QueryClientProvider client={qc}>
        <Queue onName={vi.fn()} onReAdd={onReAdd} />
      </QueryClientProvider>,
    )
    const item = screen.getByTestId('download-4')
    expect(within(item).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    act(() => within(item).getByRole('button', { name: 'Edit and re-add' }).click())
    expect(onReAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 4, status }))
  })

  it('offers no Edit and re-add on a row still downloading', () => {
    const qc = createQueryClient()
    act(() => applyState(qc, state([row(5, 'downloading')])))
    render(
      <QueryClientProvider client={qc}>
        <Queue onName={vi.fn()} onReAdd={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.queryByRole('button', { name: 'Edit and re-add' })).not.toBeInTheDocument()
  })
})
