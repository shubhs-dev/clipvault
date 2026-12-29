import { useQuery } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { NameFill, Video } from '@/api/models'
import { CopyCompare } from '@/components/copies/copy-compare'
import { KeepOnly } from '@/components/copies/keep-only'
import { useTrashMany } from '@/components/copies/use-trash-many'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PRIMARY_ACTION } from '@/lib/dialog-shortcuts'

interface CompareDialogProps {
  /** The two ticked videos' ids, in the order picked. */
  ids: [number, number]
  onClose: () => void
  /** One of them went to the Trash. */
  onTrashed: (id: number) => void
}

/** What the content fingerprints say about the pair. */
function pictureText(same: boolean | null | undefined): string {
  if (same === true) return 'Their pictures match: most likely the same video.'
  if (same === false) return 'Their pictures differ: most likely different videos.'
  return "Their pictures can't tell: not fingerprinted yet, or their lengths differ too much."
}

/**
 * Review for any two library videos, for a pair the pipeline didn't catch: the same facts
 * side by side (ffprobe's included, ✓ on the better and a suggestion), then keep one and trash
 * the other, confirmed first. Done (⌘/Ctrl+Enter) or Esc closes it with both kept.
 */
export function CompareDialog({ ids: [a, b], onClose, onTrashed }: CompareDialogProps) {
  const trashMany = useTrashMany()
  const pair = useQuery({ queryKey: keys.compare([a, b]), queryFn: () => endpoints.compare([a, b]) })
  const [first, second] = pair.data?.videos ?? []

  const trash = async (video: Video, keep: Video, drop: number[], fill?: NameFill) => {
    if (video.id == null) throw new Error('This video has no id yet')
    await trashMany([video], drop, keep, fill)
    onTrashed(video.id)
    onClose()
  }

  return (
    <ResponsiveDialog onOpenChange={(open) => !open && onClose()}>
      <ResponsiveDialogContent className="sm:max-w-3xl">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Compare two videos</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            {pair.data ? pictureText(pair.data.same_picture) : 'The same facts Review shows, side by side.'}
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody>
          {pair.error ? (
            <p className="text-destructive text-sm">{pair.error.message}</p>
          ) : first && second ? (
            <CopyCompare
              copies={[
                {
                  label: 'First',
                  video: first,
                  action: (
                    <KeepOnly
                      keep={first}
                      trash={[second]}
                      fill={pair.data?.fills[0]}
                      onConfirm={(drop, fill) => trash(second, first, drop, fill)}
                    />
                  ),
                },
                {
                  label: 'Second',
                  video: second,
                  action: (
                    <KeepOnly
                      keep={second}
                      trash={[first]}
                      fill={pair.data?.fills[1]}
                      onConfirm={(drop, fill) => trash(first, second, drop, fill)}
                    />
                  ),
                },
              ]}
              judgement={pair.data?.judgement ?? null}
            />
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="aspect-video w-full" />
              <Skeleton className="aspect-video w-full" />
            </div>
          )}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button type="button" onClick={onClose} {...PRIMARY_ACTION}>
            Done
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
