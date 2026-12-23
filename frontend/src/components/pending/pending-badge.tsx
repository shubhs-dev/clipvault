import type { Video } from '@/api/models'
import { usePendingFor } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { badgeText } from './describe'

/** On a video with an edit waiting for the library's disk; nothing on any other. */
export function PendingBadge({ video }: { video: Pick<Video, 'id'> }) {
  const edit = usePendingFor(video.id)
  if (!edit) return null
  return <Badge variant={edit.error ? 'destructive' : 'secondary'}>{badgeText(edit)}</Badge>
}
