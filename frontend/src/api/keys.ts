// Query-cache keys. `useEvents()` writes the server's state under these, split so that a
// component subscribed to one download row re-renders only when that row changes.
export const keys = {
  me: ['me'] as const,
  state: ['state'] as const,
  connected: ['events', 'connected'] as const,
  downloadIds: ['downloads', 'ids'] as const,
  download: (id: number) => ['downloads', 'row', id] as const,
  overall: ['overall'] as const,
  pipeline: ['pipeline'] as const,
  reviewCount: ['review', 'count'] as const,
  // Everything the Library screen reads shares the `library` prefix, so one invalidation
  // after a rename, trash, merge or dismissal refreshes all of it.
  libraryAll: ['library'] as const,
  library: (query: object) => ['library', 'list', query] as const,
  libraryVideo: (id: number) => ['library', 'video', id] as const,
  libraryMedia: (id: number) => ['library', 'media', id] as const,
  parts: ['library', 'parts'] as const,
  compare: (ids: number[]) => ['library', 'compare', ids] as const,
  duplicates: (query: object) => ['library', 'duplicates', query] as const,
  /** Keyed by what in the live state can change the list, so it refetches then. */
  inProgress: (change: string) => ['library', 'in-progress', change] as const,
  mergePlan: (ids: number[]) => ['library', 'merge-plan', ids] as const,
  review: ['review', 'items'] as const,
  pendingAll: ['pending'] as const,
  /** Keyed by the live state's word on the list, so it refetches when that changes. */
  pending: (revision: number | undefined) => ['pending', revision] as const,
  seen: (url: string) => ['downloads', 'seen', url] as const,
  suggest: (kind: string, q: string) => ['suggest', kind, q] as const,
  // Under `name`: accepting a suggestion invalidates every naming answer, and this list.
  remembered: ['name', 'remembered'] as const,
  about: ['about'] as const,
  extensionToken: ['settings', 'extension'] as const,
  ytdlpOptions: ['settings', 'ytdlp'] as const,
}
