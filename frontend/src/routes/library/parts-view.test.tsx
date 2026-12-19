import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PartGroup, PartMember } from '@/api/models'
import { video } from '@/test/fixtures'
import { json, posted, record, renderWithClient, resetPosted, stubApi } from '@/test/render'
import { PartsView } from './parts-view'

afterEach(() => vi.unstubAllGlobals())

const member = (id: number, n: number): PartMember => ({
  ...video(id, { title: 'Ridge Walk' }),
  first: n,
  last: n,
  total: 3,
})
const group = (over: Partial<PartGroup> = {}): PartGroup => ({
  sure: true,
  gaps: [],
  doubled: [],
  ids: [1, 2],
  name: { people: 'Carol', title: 'Ridge Walk', collection: 'Peaks' },
  members: [member(1, 1), member(2, 2)],
  ...over,
})

function api(groups: PartGroup[]) {
  resetPosted()
  stubApi({
    'GET /api/library/parts': () => json(200, { groups }),
    'POST /api/library/parts/dismiss': record('dismiss', () => json(200, { ok: true })),
  })
}

describe('the Parts view', () => {
  it('lists a set with its part labels and what is missing, and merges it', async () => {
    api([group({ gaps: [3] })])
    const onMerge = vi.fn()
    renderWithClient(<PartsView onOpen={vi.fn()} onMerge={onMerge} />)
    expect(await screen.findByText('Part 1 of 3')).toBeInTheDocument()
    expect(screen.getByText('Part 2 of 3')).toBeInTheDocument()
    expect(screen.getByText('Part 3 is missing.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Merge…' }))
    expect(onMerge).toHaveBeenCalledWith(expect.objectContaining({ gaps: [3] }))
  })

  it('will not merge a set with a part twice', async () => {
    api([group({ doubled: [2] })])
    renderWithClient(<PartsView onOpen={vi.fn()} onMerge={vi.fn()} />)
    expect(await screen.findByText(/Part 2 appears more than once/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Merge…' })).toBeDisabled()
  })

  it('remembers a set as "not parts" by its ids', async () => {
    api([group({ sure: false })])
    renderWithClient(<PartsView onOpen={vi.fn()} onMerge={vi.fn()} />)
    expect(await screen.findByText('similar titles')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Not parts' }))
    await vi.waitFor(() => expect(posted.dismiss).toEqual([{ ids: [1, 2] }]))
  })

  it('says so when nothing looks like parts', async () => {
    api([])
    renderWithClient(<PartsView onOpen={vi.fn()} onMerge={vi.fn()} />)
    expect(await screen.findByText('No videos look like parts of one.')).toBeInTheDocument()
  })
})
