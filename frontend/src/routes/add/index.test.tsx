import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { DownloadRow, NameOut, State } from '@/api/models'
import { captureSend, clearSent, getSent } from '@/lib/sent'
import { json, renderWithClient, stubApi } from '@/test/render'
import { AddPage } from '.'
import { clearHandoff, getHandoff, handOff } from './handoff'

const STATE: State = {
  version: 1, mode: 'library', library: '/lib', library_name: 'lib', target: '/lib', downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null, review_count: 0, index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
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
  const handoff = getHandoff()
  if (handoff) clearHandoff(handoff.seq)
  window.history.replaceState(null, '', '/')
})

/** What video-helper does: load `#send?…` into the tab. */
function send(url: string, title: string) {
  act(() => {
    window.history.replaceState(null, '', `/add#send?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}`)
    captureSend()
  })
}

/** Render the page and apply one event-stream message (and the cache notifications it
 * schedules). */
async function renderPage(state: State = STATE) {
  const result = renderWithClient(<AddPage />)
  await act(async () => {
    applyState(result.queryClient, state)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return result
}

const row = (id: number, status: DownloadRow['status'], over: Partial<DownloadRow> = {}): DownloadRow => ({
  id, url: `https://devtube.example/${id}`, name: '', page_title: '', status, error: '', file: '',
  library_path: '', added_at: '', fetching: false, percent: 0, speed: '', eta: '', ...over,
})

const link = () => screen.getByLabelText<HTMLInputElement>('Link')
const pageTitle = () => screen.getByLabelText<HTMLInputElement>('Page title')

describe('a link sent from the browser', () => {
  it('fills the form when the page opens with one', async () => {
    send('https://devtube.example/1', 'Erin - Tokyo Alleys')
    await renderPage()
    expect(link().value).toBe('https://devtube.example/1')
    expect(pageTitle().value).toBe('Erin - Tokyo Alleys')
  })

  it('fills an empty form straight away', async () => {
    await renderPage()
    send('https://devtube.example/2', 'Second')
    expect(link().value).toBe('https://devtube.example/2')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('asks before replacing a form that holds something, and can keep it', async () => {
    const user = userEvent.setup()
    await renderPage()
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
    await renderPage()
    send('https://devtube.example/4', 'Fourth')
    send('https://devtube.example/5', 'Fifth')

    await user.click(await screen.findByRole('button', { name: 'Replace' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(link().value).toBe('https://devtube.example/5')
    expect(pageTitle().value).toBe('Fifth')
  })

  it('is let go when the form is cleared', async () => {
    const user = userEvent.setup()
    await renderPage()
    send('https://devtube.example/6', 'Sixth')
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(link().value).toBe('')
    expect(getSent()).toBeNull()
  })
})

describe('a download handed over from the Downloads page', () => {
  it('starts the form with a row to name, with its latest data', async () => {
    handOff('naming', row(7, 'naming'))
    await renderPage({ ...STATE, downloads: [row(7, 'naming', { page_title: 'Fetched - Title' })] })
    expect(link().value).toBe('https://devtube.example/7')
    expect(pageTitle().value).toBe('Fetched - Title')
  })

  it('starts the form with a failed row to re-add', async () => {
    handOff('reAdd', row(8, 'failed', { name: 'Erin - Tokyo Alleys - City Walks' }))
    await renderPage({ ...STATE, downloads: [row(8, 'failed', { name: 'Erin - Tokyo Alleys - City Walks' })] })
    expect(link().value).toBe('https://devtube.example/8')
    expect(screen.getByText('Re-add a download')).toBeInTheDocument()
  })

  it('ignores a row handed over that has moved on since', async () => {
    handOff('reAdd', row(9, 'failed'))
    await renderPage({ ...STATE, downloads: [row(9, 'downloading')] })
    expect(link().value).toBe('')
  })

  it('asks before a sent link replaces it, and is let go when the form is cleared', async () => {
    const user = userEvent.setup()
    handOff('naming', row(10, 'naming', { page_title: 'Tenth' }))
    await renderPage({ ...STATE, downloads: [row(10, 'naming', { page_title: 'Tenth' })] })
    send('https://devtube.example/11', 'Eleventh')
    await user.click(await screen.findByRole('button', { name: 'Keep the form' }))
    expect(link().value).toBe('https://devtube.example/10')

    await user.click(screen.getByRole('button', { name: 'Stop naming' }))
    expect(link().value).toBe('')
    expect(getHandoff()).toBeNull()
  })
})
