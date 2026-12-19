import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { libraryVideo, page } from '@/test/fixtures'
import { json, renderWithClient, stubApi } from '@/test/render'
import type { LibraryQuery } from './models'
import { useLibrary } from './queries'

afterEach(() => vi.unstubAllGlobals())

function Names() {
  const [person, setPerson] = useState<string>()
  const [view, setView] = useState<LibraryQuery['view']>()
  const library = useLibrary({ view, person })
  const videos = library.data?.pages.flatMap((p) => p.videos) ?? []
  return (
    <>
      <ul>
        {videos.map((v) => (
          <li key={v.id}>{v.title}</li>
        ))}
      </ul>
      <button onClick={() => setPerson('Bob')}>Bob</button>
      <button onClick={() => setView('unnamed')}>Badly named</button>
      {library.isPending && <p>Loading</p>}
      {library.hasNextPage && <button onClick={() => void library.fetchNextPage()}>more</button>}
    </>
  )
}

describe('useLibrary', () => {
  it("pages through the library with the API's offset", async () => {
    const offsets: (string | null)[] = []
    stubApi({
      'GET /api/library': (request) => {
        const offset = new URL(request.url).searchParams.get('offset')
        offsets.push(offset)
        return json(
          200,
          offset === '0'
            ? page([libraryVideo(1), libraryVideo(2)], { total: 3, offset: 0 })
            : page([libraryVideo(3)], { total: 3, offset: 2 }),
        )
      },
    })
    renderWithClient(<Names />)
    expect(await screen.findByText('Clip 2')).toBeInTheDocument()
    expect(screen.queryByText('Clip 3')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'more' }))
    expect(await screen.findByText('Clip 3')).toBeInTheDocument()
    expect(screen.getByText('Clip 1')).toBeInTheDocument()
    expect(offsets).toEqual(['0', '2'])
    expect(screen.queryByRole('button', { name: 'more' })).not.toBeInTheDocument()
  })

  it('starts again from the first page when a filter changes', async () => {
    const asked: string[] = []
    stubApi({
      'GET /api/library': (request) => {
        const q = new URL(request.url).searchParams
        asked.push(`${q.get('person') ?? ''}@${q.get('offset')}`)
        return json(200, page([libraryVideo(q.get('person') ? 9 : 1)], { total: 1 }))
      },
    })
    renderWithClient(<Names />)
    expect(await screen.findByText('Clip 1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Bob' }))
    expect(await screen.findByText('Clip 9')).toBeInTheDocument()
    expect(asked).toEqual(['@0', 'Bob@0'])
  })

  it('keeps the old list on screen while a filter change loads', async () => {
    let answerBob = () => {}
    stubApi({
      'GET /api/library': (request) => {
        const reply = json(
          200,
          page([libraryVideo(new URL(request.url).searchParams.get('person') ? 9 : 1)], { total: 1 }),
        )
        if (!new URL(request.url).searchParams.get('person')) return reply
        return new Promise((resolve) => (answerBob = () => resolve(reply)))
      },
    })
    renderWithClient(<Names />)
    expect(await screen.findByText('Clip 1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Bob' }))
    expect(screen.getByText('Clip 1')).toBeInTheDocument()
    expect(screen.queryByText('Loading')).not.toBeInTheDocument()
    answerBob()
    expect(await screen.findByText('Clip 9')).toBeInTheDocument()
  })

  it("doesn't pass another view's list off as this one's while it loads", async () => {
    let answerUnnamed = () => {}
    stubApi({
      'GET /api/library': (request) => {
        const unnamed = new URL(request.url).searchParams.get('view') === 'unnamed'
        const reply = json(200, page([libraryVideo(unnamed ? 7 : 1)], { total: 1 }))
        if (!unnamed) return reply
        return new Promise((resolve) => (answerUnnamed = () => resolve(reply)))
      },
    })
    renderWithClient(<Names />)
    expect(await screen.findByText('Clip 1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Badly named' }))
    expect(await screen.findByText('Loading')).toBeInTheDocument()
    expect(screen.queryByText('Clip 1')).not.toBeInTheDocument()
    answerUnnamed()
    expect(await screen.findByText('Clip 7')).toBeInTheDocument()
  })
})
