import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { json, renderWithClient, stubApi } from '@/test/render'
import { libraryVideo } from '@/test/fixtures'
import { DuplicateGroups } from './duplicates'
import { groupDuplicates } from './helpers'

const day1 = (id: number, group: number, why: 'name' | 'picture' = 'name') =>
  libraryVideo(id, {
    title: 'Day 1', group, why, why_text: why === 'name' ? 'same name and picture' : 'same picture, different names',
    group_ids: [id, id + 1],
  })

describe('the Duplicates view', () => {
  it('groups the flat list into its sets, joining a set that spans two pages', () => {
    const sets = groupDuplicates([day1(1, 0), day1(2, 0), day1(3, 1)])
    expect(sets.map((s) => s.videos.map((v) => v.id))).toEqual([[1, 2], [3]])
  })

  it('says why a set is one, and offers "Not the same video" only for a picture match', async () => {
    const fetchMock = stubApi({ 'POST /api/library/duplicates/dismiss': () => json(200, { ok: true }) })
    renderWithClient(<DuplicateGroups videos={[day1(1, 0), day1(2, 0), day1(5, 1, 'picture'), day1(6, 1, 'picture')]} onOpen={vi.fn()} />)
    expect(screen.getByText('same name and picture')).toBeInTheDocument()
    expect(screen.getByText('same picture, different names')).toBeInTheDocument()
    const dismiss = screen.getAllByRole('button', { name: 'Not the same video' })
    expect(dismiss).toHaveLength(1)

    await userEvent.click(dismiss[0]!)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const request = fetchMock.mock.calls[0]![0] as Request
    expect(await request.json()).toEqual({ ids: [5, 6] })
  })
})
