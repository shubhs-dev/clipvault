// The page's reading of where the library lives and whether its disk is there.
import type { LibraryDisk } from '@/api/models'

/** Why the library's disk can't be worked on, for the page; '' when it can. */
export function diskProblem(disk: LibraryDisk | undefined): string {
  if (disk === 'missing') return "The library's disk isn't connected."
  if (disk === 'foreign') return "The disk at the library's place holds a different library."
  if (disk === 'unidentified') return "The disk at the library's place has no library ID, so clipvault won't touch it."
  return ''
}
