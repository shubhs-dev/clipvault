import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { NameFill, Video } from '@/api/models'
import { toastQueued } from '@/components/pending/describe'

const plural = (n: number) => `${n} ${n === 1 ? 'video' : 'videos'}`

/**
 * Moves videos to the Trash for a confirm dialog, and gives the ids that went. Some staying
 * behind is a toast that says which and why; none going throws, so the dialog stays open with
 * the reason. `drop` is the confirm's: the pending edits it may drop. With `keep`, the server moves nothing
 * unless that copy's file is there; with `fill` too, that copy then gets the name.
 */
export function useTrashMany() {
  const queryClient = useQueryClient()
  return async (videos: Video[], drop: number[], keep?: Video, fill?: NameFill): Promise<number[]> => {
    const named = new Map(videos.flatMap((v) => (v.id == null ? [] : [[v.id, v.filename] as const])))
    const name = fill && { people: fill.people, title: fill.title, collection: fill.collection }
    const answer = await endpoints.trashMany([...named.keys()], keep?.id ?? undefined, drop, name)
    const { results } = answer
    void queryClient.invalidateQueries({ queryKey: keys.libraryAll })
    const gone = results.filter((r) => r.ok).map((r) => r.id)
    const failed = results.filter((r) => !r.ok)
    const why = failed.map((r) => `${named.get(r.id) ?? r.path}: ${r.error}`).join('; ')
    if (gone.length === 0) throw new Error(why || 'Nothing was moved to the Trash')
    const queued = results.some((r) => r.queued)
    if (failed.length)
      toast.error(
        `${queued ? 'Trash pending for' : 'Moved'} ${plural(gone.length)}${queued ? '' : ' to the Trash'}; ${failed.length} stayed: ${why}`,
      )
    else if (queued) toastQueued(`Move ${plural(gone.length)} to the Trash`)
    else
      toast.success(`Moved ${plural(gone.length)} to the Trash`, {
        description: answer.renamed ? `Kept as ${answer.renamed}` : undefined,
      })
    if (answer.rename_error) toast.error(`The copy you kept has its old name: ${answer.rename_error}`)
    return gone
  }
}
