import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MergePlan } from '@/api/models'
import { draft, page, video } from '@/test/fixtures'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { MergeDialog } from './merge-dialog'

afterEach(() => vi.unstubAllGlobals())

const parts = [video(1, { filename: 'Carol - Ridge Part 1.mp4' }), video(2, { filename: 'Carol - Ridge Part 2.mp4' })]
const plan = (over: Partial<MergePlan> = {}): MergePlan => ({
  ids: [1, 2],
  members: parts,
  name: { people: 'Carol', title: 'Ridge', collection: 'Peaks' },
  ext: '.mp4',
  notes: [{ level: 'ok', text: "The parts match, so they're joined as they are." }],
  blocking: false,
  waits: false,
  ...over,
})

function api(over: Partial<MergePlan> = {}) {
  resetPosted()
  return stubApi({
    'POST /api/library/merge/plan': async (r) => {
      const { ids } = (await r.json()) as { ids: number[] }
      ;(posted.plan ??= []).push({ ids })
      return json(200, plan({ ids, ...(ids.length < 2 ? { blocking: true } : over) }))
    },
    'POST /api/name/fields': () => json(200, draft('Carol - Ridge - Peaks')),
    'GET /api/suggest': () => json(200, { suggestions: [] }),
    'GET /api/library': () => json(200, page(parts)),
    'POST /api/library/merge': record('merge', () =>
      json(201, {
        queued: over.waits ?? false,
        job: over.waits ? null : { id: 1, paths: [], name: 'x', state: 'queued', detail: '', output: '' },
      }),
    ),
  })
}

describe('the merge dialog', () => {
  it("shows concatvid's notes and the name, and queues the merge only after a confirmation", async () => {
    api()
    const onQueued = vi.fn()
    renderWithClient(<MergeDialog request={{ members: parts, gaps: [] }} onClose={vi.fn()} onQueued={onQueued} />)
    expect(await screen.findByText(/joined as they are/)).toBeInTheDocument()
    const merge = await screen.findByRole('button', { name: 'Merge 2 videos…' })
    await vi.waitFor(() => expect(merge).toBeEnabled())

    await userEvent.click(merge)
    const sure = await screen.findByRole('alertdialog', { name: 'Queue this merge?' })
    expect(posted.merge).toBeUndefined()
    await userEvent.click(within(sure).getByRole('button', { name: 'Queue merge' }))
    await vi.waitFor(() => expect(onQueued).toHaveBeenCalled())
    expect(posted.merge).toEqual([{ ids: [1, 2], people: 'Carol', title: 'Ridge', collection: 'Peaks' }])
  })

  it('says it only goes on the pending list with the disk away', async () => {
    api({ waits: true, notes: [{ level: 'info', text: "The library's disk is away" }] })
    const onQueued = vi.fn()
    renderWithClient(<MergeDialog request={{ members: parts, gaps: [] }} onClose={vi.fn()} onQueued={onQueued} />)
    const merge = await screen.findByRole('button', { name: 'Merge 2 videos…' })
    await vi.waitFor(() => expect(merge).toBeEnabled())
    await userEvent.click(merge)
    const sure = await screen.findByRole('alertdialog', { name: 'Add this merge to the pending edits?' })
    await userEvent.click(within(sure).getByRole('button', { name: 'Add to pending edits' }))
    await vi.waitFor(() => expect(onQueued).toHaveBeenCalled())
  })

  it('joins in the order set here, and drops an unticked part', async () => {
    api()
    renderWithClient(<MergeDialog request={{ members: parts, gaps: [] }} onClose={vi.fn()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Move Carol - Ridge Part 1.mp4 down' }))
    await vi.waitFor(() => expect(posted.plan?.at(-1)).toEqual({ ids: [2, 1] }))
    const merge = await screen.findByRole('button', { name: 'Merge 2 videos…' })
    await vi.waitFor(() => expect(merge).toBeEnabled())
    // Untick one: fewer than two parts can't be merged.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Include Carol - Ridge Part 2.mp4' }))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Merge 1 videos…' })).toBeDisabled())
  })

  it('says when a search finds no other video to add', async () => {
    api()
    renderWithClient(<MergeDialog request={{ members: parts, gaps: [] }} onClose={vi.fn()} />)
    // The only matches are the parts already in the merge.
    await userEvent.type(await screen.findByLabelText('Add another video'), 'Ridge')
    expect(await screen.findByText('No other video matches “Ridge”.')).toBeInTheDocument()
  })

  it('cannot be queued while concatvid blocks it', async () => {
    api({ blocking: true, notes: [{ level: 'block', text: 'A part is missing audio.' }] })
    renderWithClient(<MergeDialog request={{ members: parts, gaps: [] }} onClose={vi.fn()} />)
    expect(await screen.findByText(/A part is missing audio/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Merge 2 videos…' })).toBeDisabled()
  })

  it('asks for the missing part to be acknowledged', async () => {
    api()
    renderWithClient(<MergeDialog request={{ members: parts, gaps: [2] }} onClose={vi.fn()} />)
    const merge = await screen.findByRole('button', { name: 'Merge 2 videos…' })
    await screen.findByText(/joined as they are/)
    expect(merge).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: /Merge anyway/ }))
    await vi.waitFor(() => expect(merge).toBeEnabled())
  })
})
