import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, SearchX } from 'lucide-react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { DuplicateSet, Video } from '@/api/models'
import { useDuplicates } from '@/api/queries'
import { COPY_CARD, KEEP_ALL } from '@/components/copies/card-keys'
import { CardKeys } from '@/components/copies/card-keys-hint'
import { CopyCompare } from '@/components/copies/copy-compare'
import { KeepOnly } from '@/components/copies/keep-only'
import { CopyPreferenceSelect } from '@/components/copies/preference'
import { useTrashMany } from '@/components/copies/use-trash-many'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useNear } from '@/hooks/use-near'
import { humanSize } from '@/lib/format'
import { LoadMore } from './load-more'
import { SET_SORT_LABEL, SET_SORTS, type SetSort } from './search'

/** The server compares at most this many at once; a bigger set goes by the database's facts. */
const COMPARE_LIMIT = 12
const SORT_ITEMS = SET_SORTS.map((value) => ({ value, label: SET_SORT_LABEL[value] }))

interface DuplicatesViewProps {
  q: string | undefined
  sort: SetSort
  onSort: (sort: SetSort) => void
  onOpen: (video: Video) => void
}

/** The files that look like one video, a card for each set: which copy to keep and why, the
 * space the others take, and one button to keep a copy and trash the rest. */
export function DuplicatesView({ q, sort, onSort, onOpen }: DuplicatesViewProps) {
  const { data, error, isPending, hasNextPage, isFetchingNextPage, fetchNextPage } = useDuplicates({ q, sort })
  const sets = data?.pages.flatMap((p) => p.sets) ?? []
  const last = data?.pages.at(-1)

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {last &&
            last.total > 0 &&
            `${last.total} ${last.total === 1 ? 'set' : 'sets'} of copies${last.frees > 0 ? ` · keeping one of each frees ${humanSize(last.frees)}` : ''}`}
        </p>
        <div className="flex items-center gap-2">
          <Select items={SORT_ITEMS} value={sort} onValueChange={(v) => v && onSort(v)}>
            <SelectTrigger size="sm" aria-label="Sort sets by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_ITEMS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <CopyPreferenceSelect />
        </div>
      </div>
      {isPending ? (
        <Skeleton className="h-80 w-full" />
      ) : error ? (
        <p className="text-destructive text-sm">{error.message}</p>
      ) : sets.length === 0 ? (
        q ? (
          <EmptyState icon={SearchX} title="Nothing matches" description="No copies here match the search." />
        ) : (
          <EmptyState icon={Copy} title="No duplicates" description="No two videos look like the same one." />
        )
      ) : (
        <>
          <CardKeys />
          {sets.map((set) => (
            <SetCard key={set.ids.join('-')} set={set} onOpen={onOpen} />
          ))}
        </>
      )}
      {hasNextPage && <LoadMore loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />}
    </>
  )
}

function SetCard({ set, onOpen }: { set: DuplicateSet; onOpen: (video: Video) => void }) {
  const trash = useTrashMany()
  // What ffprobe reads (bitrate, frame rate, audio) is asked for only once the card is near the
  // screen. Until then, and if it fails, the card shows what the database knows.
  const [ref, near] = useNear<HTMLDivElement>()
  const probed = useQuery({
    queryKey: keys.compare(set.ids),
    queryFn: () => endpoints.compare(set.ids),
    enabled: near && set.ids.length <= COMPARE_LIMIT,
  })
  const { videos, judgement, fills }: Pick<DuplicateSet, 'videos' | 'judgement' | 'fills'> = probed.data ?? set
  const head = videos.find((v) => v.complete) ?? videos[0]
  const kept = videos.find((v) => v.id !== null && v.id === judgement.suggested)
  const frees = kept ? videos.reduce((sum, v) => sum + v.size, 0) - kept.size : set.frees

  return (
    <Card
      ref={ref}
      role="region"
      aria-label={head?.title}
      {...COPY_CARD}
      className="focus-within:ring-ring scroll-mt-16 outline-none focus-within:ring-2 dark:focus-within:ring-ring"
    >
      <CardHeader>
        <CardTitle className="break-words">
          {head?.complete ? `${head.people.join(', ')} — ${head.title}` : head?.title}
        </CardTitle>
        <CardDescription>
          {set.ids.length} copies: {set.why_text}
        </CardDescription>
        {frees > 0 && (
          <CardAction>
            <Badge variant="secondary" className="tabular-nums">
              Frees {humanSize(frees)}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <CopyCompare
          copies={videos.map((video, i) => {
            const others = videos.filter((v) => v !== video)
            return {
              label: `Copy ${i + 1}`,
              video,
              link: (
                <Button
                  type="button"
                  size="xs"
                  variant="link"
                  className="self-start px-0"
                  aria-label={`Open ${video.filename}`}
                  onClick={() => onOpen(video)}
                >
                  Open
                </Button>
              ),
              action: (
                <KeepOnly
                  keep={video}
                  trash={others}
                  warning={
                    set.why === 'name, different picture'
                      ? 'Their pictures differ: these may be different videos, not copies.'
                      : undefined
                  }
                  fill={fills[i]}
                  onConfirm={(drop, fill) => trash(others, drop, video, fill)}
                />
              ),
            }
          })}
          judgement={judgement}
        />
      </CardContent>
      <CardFooter>
        <KeepAll ids={set.ids} />
      </CardFooter>
    </Card>
  )
}

/** Keeps every copy: the set isn't listed again until another video joins it. */
function KeepAll({ ids }: { ids: number[] }) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.libraryAll })
  const restore = useMutation({ mutationFn: () => endpoints.restoreDuplicates(ids), onSuccess: refresh })
  const dismiss = useMutation({
    mutationFn: () => endpoints.dismissDuplicates(ids),
    onSuccess: () => {
      toast.success('Kept them all. The set is listed again only if another copy joins it.', {
        action: { label: 'Undo', onClick: () => restore.mutate() },
      })
      return refresh()
    },
  })
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={dismiss.isPending}
      onClick={() => dismiss.mutate()}
      {...KEEP_ALL}
    >
      {ids.length === 2 ? 'Keep both' : `Keep all ${ids.length}`}
    </Button>
  )
}
