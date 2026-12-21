// Notifications from this browser: whether they're on, the browser's own permission, and the
// sound. Both choices are this browser's (each device decides for itself), in localStorage. With
// nothing stored, notifications are on where the browser already allows them, so clearing the
// site's data doesn't switch them off.
import { useSyncExternalStore } from 'react'

export const NOTIFY_KEY = 'clipvault.notify'
export const NOTIFY_SOUND_KEY = 'clipvault.notify-sound'

export interface NotifySettings {
  on: boolean
  sound: boolean
  /** The browser's word; `unsupported` where a page can't show any (no HTTPS, or an iPhone's tab). */
  permission: NotificationPermission | 'unsupported'
}

const listeners = new Set<() => void>()

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function store(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? 'on' : 'off')
  } catch {
    // Storage refused (private mode): the choice can't be kept, so it isn't made.
  }
  for (const listener of listeners) listener()
}

const permissionNow = (): NotifySettings['permission'] =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission

let last: NotifySettings | undefined

/** The settings now; the same object until one of them changes. */
export function notifySettings(): NotifySettings {
  const permission = permissionNow()
  const kept = stored(NOTIFY_KEY)
  const on = kept === null ? permission === 'granted' : kept === 'on'
  const sound = stored(NOTIFY_SOUND_KEY) !== 'off'
  if (last?.on !== on || last.sound !== sound || last.permission !== permission) last = { on, sound, permission }
  return last
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  // The other tabs' changes.
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export const useNotifySettings = (): NotifySettings => useSyncExternalStore(subscribe, notifySettings)

export const setNotifySound = (on: boolean): void => store(NOTIFY_SOUND_KEY, on)

/** Switch notifications on or off. On asks the browser first when it hasn't been asked (call
 * it from a click); refused, the page still shows a message and plays the sound. */
export async function setNotify(on: boolean): Promise<void> {
  if (on && permissionNow() === 'default') await Notification.requestPermission().catch(() => {})
  store(NOTIFY_KEY, on)
}

let audio: AudioContext | undefined

/** Browsers keep a page silent until it's been clicked or typed in: get the sound ready at the
 * first of either, so it can play later from a background tab. Returns how to stop. */
export function readySound(): () => void {
  const ready = () => {
    if (typeof AudioContext === 'undefined') return
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume().catch(() => {})
  }
  window.addEventListener('pointerdown', ready)
  window.addEventListener('keydown', ready)
  return () => {
    window.removeEventListener('pointerdown', ready)
    window.removeEventListener('keydown', ready)
  }
}

/** Two soft rising notes. Silent where the browser hasn't let the page play yet. */
export function playChime(): void {
  if (audio?.state !== 'running') return
  const start = audio.currentTime
  for (const [frequency, at] of [
    [659.25, 0],
    [987.77, 0.16],
  ] as const) {
    const note = audio.createOscillator()
    const volume = audio.createGain()
    note.frequency.value = frequency
    volume.gain.setValueAtTime(0, start + at)
    volume.gain.linearRampToValueAtTime(0.25, start + at + 0.02)
    volume.gain.exponentialRampToValueAtTime(0.001, start + at + 0.7)
    note.connect(volume).connect(audio.destination)
    note.start(start + at)
    note.stop(start + at + 0.75)
  }
}

/** Show a system notification; `onClick` runs after the tab is brought up. False when the
 * browser doesn't show it (not allowed, or Android, whose pages can't). */
export function showNotification(title: string, body: string, onClick: () => void): boolean {
  if (permissionNow() !== 'granted') return false
  try {
    // One tag: a later one takes an unread one's place. Its own sound is off, the chime is ours.
    const shown = new Notification(title, { body, tag: 'clipvault-downloads', icon: '/favicon.svg', silent: true })
    shown.onclick = () => {
      window.focus()
      shown.close()
      onClick()
    }
    return true
  } catch {
    return false
  }
}

/** Run `tell` in one of the browser's clipvault tabs only: each hears of the same event, and
 * the first to take the lock keeps it until the others have asked. */
export function inOneTab(tell: () => void): void {
  if (!navigator.locks) {
    tell()
    return
  }
  void navigator.locks.request('clipvault-notify', { ifAvailable: true }, async (lock) => {
    if (!lock) return
    tell()
    await new Promise((resolve) => setTimeout(resolve, 3000))
  })
}
