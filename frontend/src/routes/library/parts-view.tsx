import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Puzzle, TriangleAlert } from 'lucide-react'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { PartGroup, Video } from '@/api/models'
import { usePartGroups } from '@/api/queries'
import { EmptyState } from '@/components/empty-state'
import { Hint } from '@/components/hint'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { humanDuration } from '@/lib/format'
import { CardGrid } from './card-grid'
import { partLabel } from './helpers'
import { VideoCard } from './video-card'

interface PartsViewProps {
  onOpen: (video: Video) => void
  onMerge: (group: PartGroup) => void
}

/** Videos that look like parts of one, as sets: merge a set, or say it isn't one. */
export function PartsView({ onOpen, onMerge }: PartsViewProps) {
  const { data, error, isPending } = usePartGroups()
  if (isPending) return <Skeleton className="h-40 w-full" />
  if (error) return <p className="text-destructive text-sm">{error.message}</p>
  if (data.length === 0)
    return <EmptyState icon={Puzzle} title="No parts" description="No videos look like parts of one." />
  const sure = data.filter((g) => g.sure).length
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        {data.length} {data.length === 1 ? 'set' : 'sets'} of parts: {sure} with matching titles, {data.length - sure}{' '}
        with similar ones.
      </p>
      {data.map((group) => (
        <PartSet key={group.ids.join('-')} group={group} onOpen={onOpen} onMerge={onMerge} />
      ))}
    </div>
  )
}

function PartSet({ group: g, onOpen, onMerge }: { group: PartGroup } & PartsViewProps) {
  const queryClient = useQueryClient()
  const dismiss = useMutation({
    mutationFn: () => endpoints.dismissParts(g.ids),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.libraryAll }),
  })
  const total = g.members.reduce((t, m) => t + (m.duration || 0), 0)
  const doubled = g.doubled.length > 0

  return (
    <Card>
      <CardHeader>
        <CardTitle className="break-words">{g.name.title}</CardTitle>
        <CardDescription>
          {[g.name.people, g.name.collection, `${g.members.length} parts`, total ? humanDuration(total) : '']
            .filter(Boolean)
            .join(' · ')}
        </CardDescription>
        <CardAction>
          <Hint
            label={
              g.sure
                ? 'The titles match apart from the part numbers'
                : 'Most of the words match: check these really belong together'
            }
          >
            <Badge variant={g.sure ? 'secondary' : 'outline'}>{g.sure ? 'same title' : 'similar titles'}</Badge>
          </Hint>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {doubled && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription>
              Part {g.doubled.join(', ')} appears more than once. Sort out the duplicate first.
            </AlertDescription>
          </Alert>
        )}
        {g.gaps.length > 0 && <p className="text-muted-foreground text-sm">Part {g.gaps.join(', ')} is missing.</p>}
        <CardGrid>
          {g.members.map((m) => (
            <VideoCard
              key={m.path}
              video={m}
              onOpen={onOpen}
              badge={
                <span className="bg-background/90 rounded-md px-1.5 py-0.5 text-xs font-medium">{partLabel(m)}</span>
              }
            />
          ))}
        </CardGrid>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={doubled} onClick={() => onMerge(g)}>
            Merge…
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={dismiss.isPending}
            onClick={() => dismiss.mutate()}
          >
            Not parts
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
