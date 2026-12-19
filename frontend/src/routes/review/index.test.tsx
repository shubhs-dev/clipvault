import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { video } from '@/test/fixtures'
import { json, renderWithRouter, stubApi } from '@/test/render'
import { ReviewPage } from './index'

afterEach(() => vi.unstubAllGlobals())

describe('the Review page', () => {
  it('lists each parked file, or says nothing is waiting', async () => {
    stubApi({
      'GET /api/library/review': () =>
        json(200, {
          items: [{ ...video(2, { status: 'review', reason: 'ambiguous' }), library_copy: video(1), judgement: null }],
        }),
    })
    const view = renderWithRouter(<ReviewPage />)
    expect(await screen.findByText('Same video, and neither copy is clearly better')).toBeInTheDocument()
    view.unmount()

    stubApi({ 'GET /api/library/review': () => json(200, { items: [] }) })
    renderWithRouter(<ReviewPage />)
    expect(await screen.findByText('Nothing waiting for review')).toBeInTheDocument()
  })
})
