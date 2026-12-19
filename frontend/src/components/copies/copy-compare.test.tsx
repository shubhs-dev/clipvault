import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Judgement } from '@/api/models'
import { mediaInfo, video } from '@/test/fixtures'
import { renderWithRouter } from '@/test/render'
import { CopyCompare } from './copy-compare'

const copies = [
  { label: 'Copy 1', video: video(1, { resolution: '1080p', media: mediaInfo() }) },
  { label: 'Copy 2', video: video(2, { resolution: '720p', media: mediaInfo() }) },
  { label: 'Copy 3', video: video(3, { resolution: '480p', media: null }) },
]
const judged = (over: Partial<Judgement> = {}): Judgement => ({
  suggested: 1,
  why: 'Higher resolution',
  best: [['resolution'], [], []],
  ...over,
})

describe('copies compared', () => {
  it('lines three copies up, a dash where one has no value', async () => {
    renderWithRouter(<CopyCompare copies={copies} judgement={judged()} />)
    expect(await screen.findAllByRole('columnheader')).toHaveLength(3)
    const values = (name: RegExp) =>
      within(screen.getByRole('row', { name }))
        .getAllByRole('cell')
        .map((c) => c.textContent)
    expect(values(/^Resolution/)).toEqual(['1080p(better)', '720p', '480p'])
    expect(values(/^Codec/)).toEqual(['H.264 High', 'H.264 High', '–'])
    expect(screen.getAllByText('Suggested')).toHaveLength(1)
  })

  it('opens on what differs, with the rest behind Show all details', async () => {
    renderWithRouter(<CopyCompare copies={copies.slice(0, 2)} judgement={judged({ best: [['resolution'], []] })} />)
    expect(await screen.findByRole('row', { name: /^Size/ })).toBeInTheDocument()
    expect(screen.queryByRole('row', { name: /^Codec/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show all details' }))
    expect(screen.getByRole('row', { name: /^Codec/ })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /^Container/ })).toBeInTheDocument()
  })

  it('says what stands in the way when no copy is suggested', async () => {
    renderWithRouter(
      <CopyCompare
        copies={copies}
        judgement={judged({ suggested: null, why: "Too close to call: a copy's length isn't known" })}
      />,
    )
    expect(await screen.findByText("Too close to call: a copy's length isn't known.")).toBeInTheDocument()
    expect(screen.queryByText('Suggested')).not.toBeInTheDocument()
  })
})
