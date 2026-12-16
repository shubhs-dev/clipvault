import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { Video } from '@/api/models'

const plural = (n: number) => `${n} ${n === 1 ? 'video' : 'videos'}`

/**
 * Moves videos to the Trash for a confirm dialog, and gives the ids that went. Some staying
 * behind is a toast that says which and why; none going throws, so the dialog stays open with
 * the reason. With `keep`, the server moves nothing unless that copy's file is there.
 */
export function useTrashMany() {
  const queryClient = useQueryClient()
  return async (videos: Video[], keep?: Video): Promise<number[]> => {
    const named = new Map(videos.flatMap((v) => (v.id == null ? [] : [[v.id, v.filename] as const])))
    const results = await endpoints.trashMany([...named.keys()], keep?.id ?? undefined)
    void queryClient.invalidateQueries({ queryKey: keys.libraryAll })
    const gone = results.filter((r) => r.ok).map((r) => r.id)
    const failed = results.filter((r) => !r.ok)
    const why = failed.map((r) => `${named.get(r.id) ?? r.path}: ${r.error}`).join('; ')
    if (gone.length === 0) throw new Error(why || 'Nothing was moved to the Trash')
    if (failed.length) toast.error(`Moved ${plural(gone.length)} to the Trash; ${failed.length} stayed: ${why}`)
    else toast.success(`Moved ${plural(gone.length)} to the Trash`)
    return gone
  }
}
