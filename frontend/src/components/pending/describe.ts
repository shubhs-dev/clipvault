import { toast } from 'sonner'
import type { PendingEdit } from '@/api/models'

/** What a pending edit will do, in a line. */
export function describeEdit(e: PendingEdit): string {
  if (e.kind === 'rename') return `Rename to ${e.name}`
  if (e.kind === 'merge')
    return `Merge with ${e.videos
      .slice(1)
      .map((v) => v.filename)
      .join(', ')} into ${e.name}`
  if (e.kind === 'trash') return e.keep ? `Move to the Trash, keeping ${e.keep}` : 'Move to the Trash'
  if (e.decision === 'both') return `Keep both, this one as ${e.name}`
  if (e.decision === 'old') return "Keep the library's copy; this one goes to the Trash"
  return e.videos.length > 1 ? "Keep this one; the library's copy goes to the Trash" : 'Put it in the library'
}

const BADGE = {
  rename: 'Rename pending',
  trash: 'Trash pending',
  decide: 'Decision pending',
  merge: 'Merge pending',
} as const

export const badgeText = (e: PendingEdit) => (e.error ? "Couldn't apply" : BADGE[e.kind])

/** After an edit made with the library's disk away: it's saved, not done. */
export function toastQueued(what: string): void {
  toast.success(`${what}: pending`, { description: 'Nothing changes until you apply it, once the disk is back.' })
}
