import { usePipeline } from '@/api/queries'
import { MergeJobs } from '@/components/merge-jobs'
import { PageBody, PageHeader } from '@/components/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { PipelinePanel, RecentResults } from './pipeline-panel'

/** The encode pipeline, the merges it runs, and what it finished lately. */
export function EncodingPage() {
  const pipeline = usePipeline()
  return (
    <>
      <PageHeader title="Encoding" />
      <PageBody className="mx-auto w-full max-w-6xl">
        {pipeline === undefined ? (
          <Skeleton className="h-32 w-full" />
        ) : pipeline === null ? (
          <p className="text-muted-foreground text-sm">
            Nothing is encoded in download-only mode: downloads wait in their folder until they're moved into the
            library.
          </p>
        ) : (
          <>
            <PipelinePanel pipeline={pipeline} />
            {pipeline.merges.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Merges</CardTitle>
                </CardHeader>
                <CardContent className="text-sm">
                  <MergeJobs merges={pipeline.merges} />
                </CardContent>
              </Card>
            )}
            <RecentResults recent={pipeline.recent} />
          </>
        )}
      </PageBody>
    </>
  )
}
