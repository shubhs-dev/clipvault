// How the Library lays out its videos: a sortable list, or a grid of small, medium or large
// cards. It's a choice of this browser (a phone and the Mac may want different ones), so it's
// kept in localStorage, not the URL.
import { useSyncExternalStore } from 'react'

export const LAYOUTS = ['list', 'grid-s', 'grid-m', 'grid-l'] as const
export type Layout = (typeof LAYOUTS)[number]
export const LAYOUT_LABEL: Record<Layout, string> = {
  list: 'List',
  'grid-s': 'Small grid',
  'grid-m': 'Medium grid',
  'grid-l': 'Large grid',
}
export const DEFAULT_LAYOUT: Layout = 'grid-m'
export const LAYOUT_KEY = 'clipvault.library.layout'

const listeners = new Set<() => void>()
let current: Layout | undefined

function read(): Layout {
  try {
    const stored = localStorage.getItem(LAYOUT_KEY)
    return LAYOUTS.find((l) => l === stored) ?? DEFAULT_LAYOUT
  } catch {
    return DEFAULT_LAYOUT // storage blocked: the default, every time
  }
}

export function setLayout(layout: Layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, layout)
  } catch {
    // storage blocked: the choice lasts until the page reloads
  }
  current = layout
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The layout this browser chose last, and a setter that remembers it. */
export function useLayout(): [Layout, (layout: Layout) => void] {
  const layout = useSyncExternalStore(subscribe, () => (current ??= read()))
  return [layout, setLayout]
}

/** Forget the cached choice (tests: each starts from what localStorage holds). */
export function resetLayoutCache() {
  current = undefined
}
