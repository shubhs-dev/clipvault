// The accent colour, as `data-accent` on <html> (accents.css holds the colours). Kept in
// localStorage: a preference of this browser, like the theme. Absent is indigo.
import { useSyncExternalStore } from 'react'

export const ACCENTS = ['indigo', 'blue', 'sky', 'violet', 'green', 'neutral'] as const
export type Accent = (typeof ACCENTS)[number]
export const ACCENT_LABEL: Record<Accent, string> = {
  indigo: 'Indigo',
  blue: 'Blue',
  sky: 'Sky',
  violet: 'Violet',
  green: 'Green',
  neutral: 'Neutral',
}

export const ACCENT_KEY = 'clipvault.accent'

const listeners = new Set<() => void>()

export function getAccent(): Accent {
  try {
    const stored = localStorage.getItem(ACCENT_KEY)
    return ACCENTS.find((a) => a === stored) ?? 'indigo'
  } catch {
    return 'indigo'
  }
}

/** Colours the page. Called before the first render, so nothing shows in another colour first. */
export function applyAccent(): void {
  document.documentElement.dataset.accent = getAccent()
}

export function setAccent(accent: Accent): void {
  try {
    if (accent === 'indigo') localStorage.removeItem(ACCENT_KEY)
    else localStorage.setItem(ACCENT_KEY, accent)
  } catch {
    // Storage refused (private mode): the choice can't be kept, so it isn't made.
  }
  applyAccent()
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Follows a change made in another of this browser's tabs. Returns how to stop. */
export function watchAccent(): () => void {
  const changed = (event: StorageEvent) => {
    // A null key is the whole storage being cleared.
    if (event.key !== ACCENT_KEY && event.key !== null) return
    applyAccent()
    for (const listener of listeners) listener()
  }
  window.addEventListener('storage', changed)
  return () => window.removeEventListener('storage', changed)
}

export const useAccent = (): Accent => useSyncExternalStore(subscribe, getAccent)
