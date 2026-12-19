import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { video } from '@/test/fixtures'
import { json, renderWithClient, stubApi } from '@/test/render'
import { FacetButton } from './facet-button'

afterEach(() => vi.unstubAllGlobals())

describe('a facet', () => {
  it('previews its filter on hover, and sets it on a click', async () => {
    const asked: string[] = []
    stubApi({
      'GET /api/library': (request) => {
        asked.push(new URL(request.url).search)
        return json(200, { videos: [video(1), video(2)], total: 2 })
      },
    })
    const onClick = vi.fn()
    renderWithClient(
      <FacetButton
        label="Lakes"
        title="Show the Lakes collection"
        filter={{ collection: 'Lakes' }}
        onClick={onClick}
      />,
    )
    const user = userEvent.setup()
    await user.hover(screen.getByRole('button', { name: 'Lakes' }))
    expect(await screen.findByText('2 videos', {}, { timeout: 2000 })).toBeInTheDocument()
    expect(asked).toEqual(['?collection=Lakes&view=all'])
    await user.click(screen.getByRole('button', { name: 'Lakes' }))
    expect(onClick).toHaveBeenCalledOnce()
  })
})
