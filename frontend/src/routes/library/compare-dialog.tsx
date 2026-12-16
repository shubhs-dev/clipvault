import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { Video } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { Preview, Side } from '@/routes/review/review-card'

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
 * side by side (ffprobe's included, ✓ on the better), then keep one and trash the other, each
 * confirmed first. Done (⌘/Ctrl+Enter) or Esc closes it with both kept.
 */
export function CompareDialog({ ids: [a, b], onClose, onTrashed }: CompareDialogProps) {
  const queryClient = useQueryClient()
  const pair = useQuery({ queryKey: keys.compare([a, b]), queryFn: () => endpoints.compare([a, b]) })
  const [first, second] = pair.data?.videos ?? []

  const trash = async (video: Video) => {
    if (video.id == null) throw new Error('This video has no id yet')
    await endpoints.trash(video.id)
    toast.success(`Moved ${video.filename} to the Trash`)
    onTrashed(video.id)
    onClose()
    await queryClient.invalidateQueries({ queryKey: keys.libraryAll })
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
            <div className="grid grid-cols-2 gap-3">
              <Side label="First" video={first} other={second} />
              <Side label="Second" video={second} other={first} />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="aspect-video w-full" />
              <Skeleton className="aspect-video w-full" />
            </div>
          )}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter className="flex-wrap">
          {first && second && (
            <>
              <KeepOne keep={first} trash={second} label="Keep the first, trash the second…" onConfirm={() => trash(second)} />
              <KeepOne keep={second} trash={first} label="Keep the second, trash the first…" onConfirm={() => trash(first)} />
            </>
          )}
          <Button type="button" onClick={onClose} {...PRIMARY_ACTION}>
            Done
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}

function KeepOne({ keep, trash, label, onConfirm }: { keep: Video; trash: Video; label: string; onConfirm: () => Promise<unknown> }) {
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline">
          <Trash2 data-icon="inline-start" className="text-destructive" />
          {label}
        </Button>
      }
      title="Move one to the Trash?"
      description="It goes to the Mac's Trash, not deleted, and the library forgets it. The other stays as it is."
      confirmLabel="Move to Trash"
      destructive
      onConfirm={onConfirm}
    >
      <Preview keep={keep} trash={trash} />
    </ConfirmDialog>
  )
}
