import { Inbox } from 'lucide-react'
import { useReviewCount, useReviewItems } from '@/api/queries'
import { CardKeys } from '@/components/copies/card-keys-hint'
import { CopyPreferenceSelect } from '@/components/copies/preference'
import { EmptyState } from '@/components/empty-state'
import { PageBody, PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { ReviewCard } from './review-card'

export function ReviewPage() {
  const count = useReviewCount()
  const { data, error, isPending } = useReviewItems()

  return (
    <>
      <PageHeader
        title={
          <>
            Review {count !== undefined && count > 0 && <Badge variant="secondary">{count}</Badge>}
          </>
        }
      >
        <CopyPreferenceSelect />
      </PageHeader>
      <PageBody className="mx-auto w-full max-w-3xl">
        <p className="text-muted-foreground text-sm">
          Videos the pipeline couldn't decide about: each one is the same video as a copy already in the library, but
          wasn't clearly better or worse. Keep one, or rename the new one to keep both. A kept file goes back to the
          library root, and the pipeline files it.
        </p>
        {isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : error ? (
          <p className="text-destructive text-sm">{error.message}</p>
        ) : data.length === 0 ? (
          <EmptyState icon={Inbox} title="Nothing waiting for review" />
        ) : (
          <>
            <CardKeys />
            {data.map((item) => (
              <ReviewCard key={item.id ?? item.path} item={item} />
            ))}
          </>
        )}
      </PageBody>
    </>
  )
}
