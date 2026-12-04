import { useMutation } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import { CircleSlash, Eraser, GitMerge, ListChecks } from 'lucide-react'
import { endpoints } from '@/api/endpoints'
import { usePipeline } from '@/api/queries'
import { EmptyState } from '@/components/empty-state'
import { MergeJobs } from '@/components/merge-jobs'
import { PageBody, PageHeader } from '@/components/page-header'
import { PageTabs } from '@/components/page-tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TabsContent } from '@/components/ui/tabs'
import { ENCODING_TAB_LABEL, ENCODING_TABS, type EncodingTab } from '@/lib/tabs'
import { stateText } from './format'
import { PipelineControls, PipelineNow, RecentResults } from './pipeline-panel'

/** The encode pipeline, in tabs: Now (the file being encoded, what's next, Pause / Stop now /
 * Resume), Merges, and Results (what it finished lately). */
export function EncodingPage() {
  const pipeline = usePipeline()
  const { tab } = useSearch({ strict: false }) as { tab?: string }
  const clear = useMutation({ mutationFn: endpoints.pipeline.clearRecent })

  const title =
    pipeline == null ? (
      'Encoding'
    ) : (
      <>
        Encoding
        <Badge variant={pipeline.state === 'disk_missing' ? 'destructive' : 'secondary'}>{stateText(pipeline)}</Badge>
      </>
    )

  let body
  if (pipeline === undefined) body = <Skeleton className="h-32 w-full" />
  else if (pipeline === null)
    body = (
      <EmptyState
        icon={CircleSlash}
        title="Download-only mode"
        description="Nothing is encoded in download-only mode: downloads wait in their folder until they're moved into the library."
      />
    )
  else {
    const counts: Record<EncodingTab, number | undefined> = {
      now: undefined,
      merges: pipeline.merges.length,
      results: pipeline.recent.length,
    }
    const tabs = ENCODING_TABS.map((value) => ({ value, label: ENCODING_TAB_LABEL[value], count: counts[value] }))
    const open = ENCODING_TABS.find((t) => t === tab) ?? 'now'
    const toolbar =
      open === 'now' ? (
        <PipelineControls pipeline={pipeline} />
      ) : open === 'results' && pipeline.recent.length > 0 ? (
        <Button size="sm" variant="ghost" disabled={clear.isPending} onClick={() => clear.mutate()}>
          <Eraser data-icon="inline-start" />
          Clear
        </Button>
      ) : undefined

    body = (
      <PageTabs tabs={tabs} value={open} actions={toolbar}>
        <TabsContent value="now" className="mt-4">
          <PipelineNow pipeline={pipeline} />
        </TabsContent>
        <TabsContent value="merges" className="mt-4">
          {pipeline.merges.length === 0 ? (
            <EmptyState icon={GitMerge} title="No merges" description="Merges started from the Library show up here." />
          ) : (
            <div className="rounded-xl border px-4 text-sm">
              <MergeJobs merges={pipeline.merges} />
            </div>
          )}
        </TabsContent>
        <TabsContent value="results" className="mt-4">
          {pipeline.recent.length === 0 ? (
            <EmptyState icon={ListChecks} title="No recent results" description="Files the pipeline finishes show up here." />
          ) : (
            <RecentResults recent={pipeline.recent} />
          )}
        </TabsContent>
      </PageTabs>
    )
  }

  return (
    <>
      <PageHeader title={title} />
      <PageBody className="mx-auto w-full max-w-6xl">{body}</PageBody>
    </>
  )
}
