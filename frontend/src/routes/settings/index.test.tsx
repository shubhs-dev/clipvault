import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keys } from '@/api/keys'
import type { Remembered } from '@/api/models'
import { json, posted, record, renderWithRouter, resetPosted, stubApi } from '@/test/render'
import { SettingsPage } from './index'

afterEach(() => {
  vi.unstubAllGlobals()
})

function serve(start: Remembered) {
  resetPosted()
  const token: { created: string | null } = { created: null }
  const remembered = { spellings: [...start.spellings], skips: [...start.skips] }
  stubApi({
    'GET /api/settings/naming': () => json(200, remembered),
    'POST /api/settings/keep-screen-on': record('keepScreenOn', () => json(200, {})),
    'POST /api/settings/sent-link': record('sentLink', () => json(200, {})),
    'POST /api/settings/naming/forget-spelling': record('spelling', () => {
      remembered.spellings.shift()
      return json(200, { ok: true })
    }),
    'POST /api/settings/naming/forget-skip': record('skip', () => {
      remembered.skips.shift()
      return json(200, { ok: true })
    }),
    'GET /api/settings/extension': () => json(200, { created: token.created }),
    'POST /api/settings/extension/token': () => {
      token.created = '2026-12-12T05:00:00+00:00'
      return json(200, { token: 'tok-123' })
    },
    'POST /api/settings/extension/revoke': () => {
      token.created = null
      return json(200, { ok: true })
    },
    'GET /api/settings/ytdlp': () => json(200, { sites: {}, command: 'yt-dlp' }),
    'GET /api/about': () => json(200, { version: '0.5.5', library: '/Volumes/Videos', config_dir: '/Users/me/cfg' }),
  })
}

describe('the Settings page', () => {
  it('lists what naming remembers, and forgets an entry', async () => {
    serve({ spellings: [{ kind: 'people', text: 'Atri-oc', spelling: 'Atrioc' }], skips: ['Official Video'] })
    const user = userEvent.setup()
    renderWithRouter(<SettingsPage />, { search: { tab: 'naming' } })
    const spellings = await screen.findByRole('list', { name: 'Spellings' })
    expect(within(spellings).getByRole('listitem')).toHaveTextContent(/Atri-oc.*Atrioc.*person/)
    await user.click(screen.getByRole('button', { name: 'Forget Atri-oc' }))
    await vi.waitFor(() => expect(posted.spelling).toEqual([{ kind: 'people', text: 'Atri-oc' }]))
    await vi.waitFor(() => expect(screen.queryByRole('list', { name: 'Spellings' })).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Forget Official Video' }))
    await vi.waitFor(() => expect(posted.skip).toEqual([{ text: 'Official Video' }]))
    await vi.waitFor(() => expect(screen.getAllByText('None yet.')).toHaveLength(2))
  })

  it('changes the answer for a link that arrives while the form is busy', async () => {
    serve({ spellings: [], skips: [] })
    const user = userEvent.setup()
    const { queryClient } = renderWithRouter(<SettingsPage />, { search: { tab: 'extension' } })
    act(() => void queryClient.setQueryData(keys.state, { sent_link: 'keep' }))
    const select = await screen.findByLabelText('A link that arrives while the Add form holds another')
    expect(select).toHaveTextContent('Keep the form')
    await user.click(select)
    await user.click(await screen.findByRole('option', { name: 'Ask each time' }))
    await vi.waitFor(() => expect(posted.sentLink).toEqual([{ choice: 'ask' }]))
    expect(select).toHaveTextContent('Ask each time')
  })

  it("makes the extension's token, shows it once, and revokes it", async () => {
    serve({ spellings: [], skips: [] })
    const user = userEvent.setup()
    renderWithRouter(<SettingsPage />, { search: { tab: 'extension' } })
    expect(await screen.findByText('No token: the extension can only send links.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Make a token' }))
    expect(await screen.findByLabelText('New token')).toHaveValue('tok-123')
    expect(await screen.findByText(/A token is set, made/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    expect(await screen.findByText('No token: the extension can only send links.')).toBeInTheDocument()
    expect(screen.queryByLabelText('New token')).not.toBeInTheDocument()
  })

  it('says which clipvault this is', async () => {
    serve({ spellings: [], skips: [] })
    renderWithRouter(<SettingsPage />)
    expect(await screen.findByText('0.5.5')).toBeInTheDocument()
    expect(screen.getByText('/Volumes/Videos')).toBeInTheDocument()
  })

  it("switches keeping the Mac's screen on", async () => {
    serve({ spellings: [], skips: [] })
    const { queryClient } = renderWithRouter(<SettingsPage />, { search: { tab: 'downloads' } })
    const pace = { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null, site_max: 3, site_maxes: {} }
    act(() => void queryClient.setQueryData(keys.state, { pace, keep_screen_on: false }))
    const toggle = await screen.findByRole('switch', { name: /Keep the Mac's screen on/ })
    expect(toggle).not.toBeChecked()
    await userEvent.click(toggle)
    await vi.waitFor(() => expect(posted.keepScreenOn).toEqual([{ on: true }]))
  })

  it('opens on General, and every tab has something on it', async () => {
    serve({ spellings: [], skips: [] })
    const user = userEvent.setup()
    const { queryClient } = renderWithRouter(<SettingsPage />)
    const pace = { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null, site_max: 3, site_maxes: {} }
    queryClient.setQueryData(keys.state, { copy_preference: 'quality', pace, auto_retry: true })
    expect(await screen.findByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Appearance')).toBeInTheDocument()
    for (const [tab, shown] of [
      ['Library', 'Comparing copies'],
      ['Downloads', 'Every download'],
      ['Naming', 'What naming remembers'],
      ['Extension', 'Browser extension'],
    ] as const) {
      await user.click(screen.getByRole('tab', { name: tab }))
      expect(await screen.findByText(shown)).toBeInTheDocument()
    }
  })
})
