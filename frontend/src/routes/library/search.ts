// The Library's state lives in the URL (`/library?person=…&sort=size`), so a view can be
// bookmarked and the browser's Back button steps through filters. This file is the one place
// that reads, writes and turns it into an API query.
import type { LibraryQuery, LibraryScreen } from '@/api/models'
import { LIBRARY_TABS } from '@/lib/tabs'

export const SCREENS: readonly LibraryScreen[] = LIBRARY_TABS

export const SORTS = ['name', 'added', 'people', 'collection', 'size', 'duration', 'resolution'] as const
export type Sort = (typeof SORTS)[number]
export const SORT_LABEL: Record<Sort, string> = {
  name: 'Name',
  added: 'Recently added',
  people: 'People',
  collection: 'Collection',
  size: 'Size',
  duration: 'Length',
  resolution: 'Resolution',
}
export const RESOLUTIONS = ['2160p', '1440p', '1080p', '720p', '480p', '360p'] as const

/** Whether the file has a subtitle track. */
export const SUBTITLES = ['yes', 'no'] as const
export type Subtitles = (typeof SUBTITLES)[number]
export const SUBTITLES_LABEL: Record<Subtitles, string> = { yes: 'With subtitles', no: 'Without subtitles' }

/** How the Duplicates view orders its sets. */
export const SET_SORTS = ['space', 'name'] as const
export type SetSort = (typeof SET_SORTS)[number]
export const SET_SORT_LABEL: Record<SetSort, string> = { space: 'Most space first', name: 'Name' }

export interface LibrarySearch {
  /** Absent means "all". */
  view?: LibraryScreen
  q?: string
  /** People picked from the list, separated by commas (a name can't hold one): videos with all of them. */
  person?: string
  /** Any person whose name contains this: typed in the Person filter, not picked. */
  person_has?: string
  collection?: string
  /** Any collection whose name contains this. */
  collection_has?: string
  tag?: string
  resolution?: string
  subtitles?: Subtitles
  sort?: Sort
  /** Absent: the sort's own starting direction, which the server decides and reports. */
  order?: 'asc' | 'desc'
  /** The Duplicates view's order; absent is by space. */
  sets?: SetSort
  /** The video whose dialog is open. */
  video?: number
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined)

/** Router `validateSearch`: keeps what's well-formed, drops the rest (and `view=all`, the
 * default, so the plain URL stays plain). */
export function parseSearch(search: Record<string, unknown>): LibrarySearch {
  const view = SCREENS.find((v) => v === search.view)
  const id = typeof search.video === 'number' ? search.video : Number(text(search.video))
  return {
    view: view === 'all' ? undefined : view,
    q: text(search.q),
    person: text(search.person),
    person_has: text(search.person_has),
    collection: text(search.collection),
    collection_has: text(search.collection_has),
    tag: text(search.tag),
    resolution: text(search.resolution),
    subtitles: SUBTITLES.find((s) => s === search.subtitles),
    sort: SORTS.find((s) => s === search.sort),
    order: search.order === 'asc' || search.order === 'desc' ? search.order : undefined,
    sets: search.sets === 'name' ? 'name' : undefined,
    video: Number.isInteger(id) && id > 0 ? id : undefined,
  }
}

/** What the search box and pickers can change; `video` is the dialog's, not a filter. */
export type FilterPatch = Partial<Omit<LibrarySearch, 'video'>>

/** Whether a view is a list of videos; Duplicates and Parts are sets, with queries of their own. */
export const isList = (view: LibraryScreen | undefined) => view !== 'parts' && view !== 'duplicates'

/** The API query for a list view. */
export function toQuery(search: LibrarySearch): LibraryQuery {
  return {
    view: search.view === 'unnamed' ? 'unnamed' : 'all',
    q: search.q,
    person: search.person,
    person_has: search.person_has,
    collection: search.collection,
    collection_has: search.collection_has,
    tag: search.tag,
    resolution: search.resolution,
    subtitles: search.subtitles,
    sort: search.sort,
    order: search.order,
  }
}

/** Sorting and the person/collection/resolution/subtitles filters are for the lists. */
export const takesFilters = isList
export const takesSearch = (view: LibraryScreen | undefined) => view !== 'parts'

/** The people picked, each by exactly that name. */
export const peopleOf = (search: LibrarySearch): string[] => [
  ...new Set((search.person ?? '').split(',').flatMap((name) => name.trim() || [])),
]

/** How many of the filters behind the "Filters" button are set. */
export function activeFilters(search: LibrarySearch): number {
  return [
    search.person || search.person_has,
    search.collection || search.collection_has,
    search.resolution,
    search.subtitles,
    search.tag,
    search.sort,
  ].filter(Boolean).length
}
