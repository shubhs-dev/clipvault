// The last people and collections this browser saved a name with, newest first, for pills
// beside the ones the title gives away. Kept in localStorage: a convenience of this browser,
// not library data.
import { useSyncExternalStore } from 'react'
import type { Draft } from '@/api/models'

export const RECENT_KEY = 'clipvault.recent-names'
export const RECENT_LIMIT = 5

export interface RecentNames {
  people: string[]
  collections: string[]
}

const EMPTY: RecentNames = { people: [], collections: [] }
const listeners = new Set<() => void>()
let current: RecentNames | undefined

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])

function read(): RecentNames {
  try {
    const stored = JSON.parse(localStorage.getItem(RECENT_KEY) ?? 'null') as Partial<RecentNames> | null
    return { people: strings(stored?.people), collections: strings(stored?.collections) }
  } catch {
    return EMPTY
  }
}

/** `fresh` first, then the rest of `list`, each once (case aside), at most RECENT_LIMIT. */
function remember(list: string[], fresh: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const name of [...fresh, ...list]) {
    const key = name.trim().toLowerCase()
    if (!key || key === 'unknown' || seen.has(key)) continue
    seen.add(key)
    out.push(name.trim())
  }
  return out.slice(0, RECENT_LIMIT)
}

/** Note the people and collection of a name just saved, as the server spelled them. */
export function rememberNames(draft: Draft | undefined) {
  if (!draft) return
  const now = current ?? read()
  current = {
    people: remember(
      now.people,
      draft.people.map((p) => p.text),
    ),
    collections: remember(now.collections, draft.collection ? [draft.collection.text] : []),
  }
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(current))
  } catch {
    // storage blocked: remembered until the page reloads
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRecentNames(): RecentNames {
  return useSyncExternalStore(subscribe, () => (current ??= read()))
}

/** Forget the cached copy (tests: each starts from what localStorage holds). */
export function resetRecentCache() {
  current = undefined
}
