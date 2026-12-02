import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { NameOut, State } from '@/api/models'
import { captureSend, clearSent, getSent } from '@/lib/sent'
import { json, renderWithClient, stubApi } from '@/test/render'
import { DownloadsPage } from '.'

const STATE: State = {
  version: 1, mode: 'library', library: '/lib', library_name: 'lib', target: '/lib', downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null, review_count: 0, index: null,
}

const NAME: NameOut = {
  segments: [], people: [], title: '', collection: null, stem: '', problems: [], complete: false,
  same_as: [], found: [],
}

beforeEach(() => {
  stubApi({
    'POST /api/name': () => json(200, NAME),
    'POST /api/name/fields': () => json(200, NAME),
    'GET /api/suggest': () => json(200, { suggestions: [] }),
    'GET /api/downloads/seen': () => json(200, { seen: [] }),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  const sent = getSent()
  if (sent) clearSent(sent.seq)
  window.history.replaceState(null, '', '/')
})

/** What video-helper does: load `#send?…` into the tab. */
function send(url: string, title: string) {
  act(() => {
    window.history.replaceState(null, '', `/downloads#send?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}`)
    captureSend()
  })
}

function renderPage() {
  const result = renderWithClient(<DownloadsPage />)
  act(() => applyState(result.queryClient, STATE))
  return result
}

const link = () => screen.getByLabelText<HTMLInputElement>('Link')
const pageTitle = () => screen.getByLabelText<HTMLInputElement>('Page title')

describe('a link sent from the browser', () => {
  it('fills the form when the page opens with one', () => {
    send('https://devtube.example/1', 'Erin - Tokyo Alleys')
    renderPage()
    expect(link().value).toBe('https://devtube.example/1')
    expect(pageTitle().value).toBe('Erin - Tokyo Alleys')
  })

  it('fills an empty form straight away', () => {
    renderPage()
    send('https://devtube.example/2', 'Second')
    expect(link().value).toBe('https://devtube.example/2')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('asks before replacing a form that holds something, and can keep it', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(link(), 'https://devtube.example/typed')
    send('https://devtube.example/3', 'Third')

    expect(await screen.findByRole('alertdialog')).toHaveTextContent('https://devtube.example/3')
    await user.click(screen.getByRole('button', { name: 'Keep the form' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/typed')
    expect(getSent()).toBeNull()
  })

  it('replaces a sent link not yet added when told to', async () => {
    const user = userEvent.setup()
    renderPage()
    send('https://devtube.example/4', 'Fourth')
    send('https://devtube.example/5', 'Fifth')

    await user.click(await screen.findByRole('button', { name: 'Replace' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/5')
    expect(pageTitle().value).toBe('Fifth')
  })

  it('is let go when the form is cleared', async () => {
    const user = userEvent.setup()
    renderPage()
    send('https://devtube.example/6', 'Sixth')
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(link().value).toBe('')
    expect(getSent()).toBeNull()
  })
})
