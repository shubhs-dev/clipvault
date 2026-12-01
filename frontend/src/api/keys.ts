// Query-cache keys. `useEvents()` writes the server's state under these, split so that a
// component subscribed to one download row re-renders only when that row changes.
export const keys = {
  state: ['state'] as const,
  downloadIds: ['downloads', 'ids'] as const,
  download: (id: number) => ['downloads', 'row', id] as const,
  overall: ['overall'] as const,
  pipeline: ['pipeline'] as const,
  reviewCount: ['review', 'count'] as const,
  library: (query: object) => ['library', query] as const,
  review: ['review', 'items'] as const,
}
