// The Library's tab, sort and filters, kept for as long as the browser tab is open so that
// leaving the Library and coming back through the nav finds them again. The URL stays the source
// of truth on the page itself; this only decides where the nav links go. The open video isn't kept.
import { useMemo, useSyncExternalStore } from 'react'
import type { LibraryScreen } from '@/api/models'
import { parseSearch, type LibrarySearch } from '@/routes/library/search'

export const LIBRARY_MEMORY_KEY = 'clipvault.library.search'

function withoutVideo(search: LibrarySearch): LibrarySearch {
  return { ...search, video: undefined }
}

const listeners = new Set<() => void>()

function readRaw(): string {
  try {
    return sessionStorage.getItem(LIBRARY_MEMORY_KEY) ?? ''
  } catch {
    return '' // storage blocked: nothing is remembered
  }
}

/** Remembers the Library's search (minus the open video). Call it whenever the page's search changes. */
export function rememberLibrarySearch(search: LibrarySearch) {
  const raw = JSON.stringify(withoutVideo(parseSearch({ ...search })))
  if (raw === readRaw()) return
  try {
    sessionStorage.setItem(LIBRARY_MEMORY_KEY, raw)
  } catch {
    return
  }
  listeners.forEach((l) => l())
}

/** What was remembered; empty when nothing was or storage is blocked. */
export function recalledLibrarySearch(): LibrarySearch {
  try {
    return withoutVideo(parseSearch(JSON.parse(readRaw() || '{}') as Record<string, unknown>))
  } catch {
    return {}
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** The search for a link into the Library: the remembered one, with `view` switched when given
 * (filters carry across tabs; Parts and Duplicates just ignore the ones they don't take). */
export function libraryLinkSearch(view?: LibraryScreen): LibrarySearch {
  const kept = recalledLibrarySearch()
  return view === undefined ? kept : { ...kept, view: view === 'all' ? undefined : view }
}

/** Same, as a hook that updates when the memory does. */
export function useLibraryLinkSearch(view?: LibraryScreen): LibrarySearch {
  const raw = useSyncExternalStore(subscribe, readRaw, () => '')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `raw` is the memory's version
  return useMemo(() => libraryLinkSearch(view), [raw, view])
}
