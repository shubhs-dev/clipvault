import { useReviewCount, useReviewItems } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { ReviewCard } from './review-card'

export function ReviewPage() {
  const count = useReviewCount()
  const { data, error, isPending } = useReviewItems()

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="flex items-center gap-2 text-xl font-semibold">
        Review {count !== undefined && count > 0 && <Badge variant="secondary">{count}</Badge>}
      </h1>
      <p className="text-muted-foreground text-sm">
        Videos the pipeline couldn't decide about: each one is the same video as a copy already in the library, but
        wasn't clearly better or worse. Keep one, or rename the new one to keep both. A kept file goes back to the library
        root, and the pipeline files it.
      </p>
      {isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : error ? (
        <p className="text-destructive text-sm">{error.message}</p>
      ) : data.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing waiting for review.</p>
      ) : (
        data.map((item) => <ReviewCard key={item.id ?? item.path} item={item} />)
      )}
    </div>
  )
}
