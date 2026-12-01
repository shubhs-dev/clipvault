import type { LibraryPage } from '@/api/models'

/** A name and how many videos have it, as the server lists people and collections. */
export type Facet = LibraryPage['people'][number]
