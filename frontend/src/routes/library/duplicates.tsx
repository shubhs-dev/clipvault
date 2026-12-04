import { useMutation, useQueryClient } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { LibraryVideo, Video } from '@/api/models'
import { Button } from '@/components/ui/button'
import { CardGrid, type GridSize } from './card-grid'
import { groupDuplicates } from './helpers'
import { VideoCard } from './video-card'

interface DuplicateGroupsProps {
  videos: LibraryVideo[]
  onOpen: (video: Video) => void
  /** Ticking copies, e.g. the worse ones to move to the Trash together. */
  isSelected?: (video: Video) => boolean
  onSelect?: (video: Video, selected: boolean) => void
  size?: GridSize
}

/** Each set of the same video: what it is, why the files are together, and, for a set only
 * the pictures matched, "Not the same video". */
export function DuplicateGroups({ videos, onOpen, isSelected, onSelect, size }: DuplicateGroupsProps) {
  return (
    <div className="flex flex-col gap-6">
      {groupDuplicates(videos).map((set) => (
        <section key={set.group} aria-label={set.head.title} className="flex flex-col gap-2">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="min-w-0 text-sm font-medium break-words">
              {set.head.complete ? `${set.head.people.join(', ')} — ${set.head.title}` : set.head.title}
            </h2>
            <span className="text-muted-foreground text-xs">{set.head.why_text}</span>
            {set.head.why === 'picture' && (set.head.group_ids?.length ?? 0) > 1 && (
              <NotTheSame ids={set.head.group_ids ?? []} />
            )}
          </header>
          <CardGrid size={size}>
            {set.videos.map((v) => (
              <VideoCard key={v.path} video={v} onOpen={onOpen} selected={isSelected?.(v)} onSelect={onSelect} />
            ))}
          </CardGrid>
        </section>
      ))}
    </div>
  )
}

/** Remembers the set as "not the same video": hidden until a new video joins it. */
function NotTheSame({ ids }: { ids: number[] }) {
  const queryClient = useQueryClient()
  const dismiss = useMutation({
    mutationFn: () => endpoints.dismissDuplicates(ids),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.libraryAll }),
  })
  return (
    <Button type="button" variant="outline" size="sm" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
      Not the same video
    </Button>
  )
}
