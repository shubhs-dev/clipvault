import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast, Toaster } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { DownloadRow, State } from '@/api/models'
import { NOTIFY_KEY, NOTIFY_SOUND_KEY, notifySettings } from '@/lib/notify'
import { NotifyCard } from '@/routes/settings/notify-card'
import { renderWithRouter } from '@/test/render'
import { DownloadNotifier } from './download-notifier'

const shown: { title: string; body?: string }[] = []

/** The browser's Notification, with its permission and what a request answers. */
function stubNotifications(permission: NotificationPermission, answer: NotificationPermission = permission) {
  class FakeNotification {
    static permission = permission
    static requestPermission = vi.fn(async () => (FakeNotification.permission = answer))
    onclick: (() => void) | null = null
    constructor(title: string, options?: NotificationOptions) {
      shown.push({ title, body: options?.body })
    }
    close() {}
  }
  vi.stubGlobal('Notification', FakeNotification)
  return FakeNotification
}

const state = (status: DownloadRow['status']) =>
  ({
    downloads: [{ id: 1, url: 'https://x/1', name: 'Erin - Day 9 - Peaks', page_title: '', status }],
    overall: {},
    pipeline: null,
    review_count: 0,
  }) as unknown as State

async function finishADownload() {
  const { queryClient } = renderWithRouter(
    <>
      <DownloadNotifier />
      <Toaster />
    </>,
  )
  for (const status of ['downloading', 'imported'] as const) {
    await act(async () => {
      applyState(queryClient, state(status))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
}

beforeEach(() => {
  shown.length = 0
  localStorage.clear()
})
afterEach(async () => {
  // sonner keeps its messages for the next Toaster.
  toast.dismiss()
  await new Promise((resolve) => setTimeout(resolve, 0))
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('the notification when the queue finishes', () => {
  it('is a system one while the page is in the background', async () => {
    stubNotifications('granted')
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    await finishADownload()
    expect(shown).toEqual([{ title: 'Downloads finished', body: 'Erin - Day 9 - Peaks' }])
  })

  it('is a message on the page while it is being looked at', async () => {
    stubNotifications('granted')
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    await finishADownload()
    expect(await screen.findByText('Downloads finished')).toBeInTheDocument()
    expect(shown).toEqual([])
  })

  it('stays off until switched on', async () => {
    stubNotifications('default')
    await finishADownload()
    expect(screen.queryByText('Downloads finished')).not.toBeInTheDocument()
    expect(shown).toEqual([])
  })
})

describe('its settings', () => {
  it("asks for the browser's permission when switched on, and remembers both switches", async () => {
    const api = stubNotifications('default', 'granted')
    renderWithRouter(<NotifyCard />)
    const user = userEvent.setup()
    expect(await screen.findByRole('switch', { name: 'Play a sound' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByRole('switch', { name: 'Notify me' }))
    expect(api.requestPermission).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(screen.getByRole('switch', { name: 'Notify me' })).toBeChecked())
    await user.click(screen.getByRole('switch', { name: 'Play a sound' }))
    expect(localStorage.getItem(NOTIFY_KEY)).toBe('on')
    expect(localStorage.getItem(NOTIFY_SOUND_KEY)).toBe('off')
    // Allowed by the browser: on, even once the site's data is cleared.
    localStorage.clear()
    expect(notifySettings()).toEqual({ on: true, sound: true, permission: 'granted' })
  })

  it('says so when the browser blocks them', async () => {
    stubNotifications('default', 'denied')
    renderWithRouter(<NotifyCard />)
    await userEvent.click(await screen.findByRole('switch', { name: 'Notify me' }))
    expect(await screen.findByText(/This browser is blocking clipvault's notifications/)).toBeInTheDocument()
  })
})
