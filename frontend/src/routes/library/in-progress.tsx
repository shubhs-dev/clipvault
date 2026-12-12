import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { InProgress, State } from '@/api/models'
import { useLiveState } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { CollapsibleList } from '@/components/collapsible-list'
import { Item, ItemContent, ItemTitle } from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { STAGE_TEXT } from '@/lib/in-progress'

/** What in the live state can change the list: a download's status, the file being encoded,
 * the pipeline's last result. Percentages aren't in it: they come from the live state. */
function changeKey(state: State | undefined): string {
  if (!state) return ''
  const downloads = state.downloads.map((d) => `${d.id}:${d.status}`).join(',')
  const pipeline = state.pipeline
  return [downloads, pipeline?.state, pipeline?.current?.file, pipeline?.recent[0]?.at].join('|')
}

const stem = (file: string) => file.replace(/\.[^.]+$/, '')

/** Live progress over the listed one: the download's row, or the encode the pipeline reports. */
function percentOf(item: InProgress, state: State | undefined): number | null {
  if (item.download_id != null) {
    const row = state?.downloads.find((d) => d.id === item.download_id)
    if (row?.status === 'downloading') return row.percent
  }
  const current = state?.pipeline?.current
  if (item.stage === 'encoding' && current && stem(current.file) === item.name) return current.percent
  return item.percent ?? null
}

/** Videos on their way into the library, above what it holds: a download in the queue, or a
 * file in the library's root waiting for (or in) the pipeline's encode. The library itself
 * only lists a video once the pipeline has filed it. */
export function InProgressList() {
  const state = useLiveState()
  const { data: items = [] } = useQuery({
    queryKey: keys.inProgress(changeKey(state)),
    queryFn: endpoints.inProgress,
    placeholderData: keepPreviousData,
  })
  if (items.length === 0) return null
  return (
    <section aria-labelledby="in-progress-heading" className="flex flex-col gap-2">
      <h2 id="in-progress-heading" className="text-muted-foreground text-sm font-medium">
        On the way in
      </h2>
      <CollapsibleList
        items={items}
        label="On the way in"
        filterText={(item) => item.name}
        render={(item) => {
          const percent = percentOf(item, state)
          return (
            <Item key={`${item.download_id ?? 'root'}-${item.name}`} variant="outline" size="sm" role="listitem">
              <ItemContent className="min-w-0 gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ItemTitle className="min-w-0 font-mono break-words">{item.name}</ItemTitle>
                  <Badge variant="secondary">{STAGE_TEXT[item.stage]}</Badge>
                </div>
                {percent !== null && <Progress value={percent} aria-label={`${item.name}: ${STAGE_TEXT[item.stage]}`} />}
              </ItemContent>
            </Item>
          )
        }}
      />
    </section>
  )
}
