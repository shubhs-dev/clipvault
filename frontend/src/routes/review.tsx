import { useReviewCount, useReviewItems } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export function ReviewPage() {
  const count = useReviewCount()
  const { data, error, isPending } = useReviewItems()

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="flex items-center gap-2 text-xl font-semibold">
        Review {count !== undefined && <Badge variant="secondary">{count}</Badge>}
      </h1>
      {isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : error ? (
        <p className="text-destructive text-sm">{error.message}</p>
      ) : data.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing waiting for a decision.</p>
      ) : (
        data.map((item) => (
          <Card key={item.path}>
            <CardContent className="flex flex-col gap-1 text-sm">
              <div className="font-medium">{item.filename}</div>
              <div className="text-muted-foreground">{item.reason}</div>
              {item.library_copy && <div>vs. {item.library_copy.filename}</div>}
            </CardContent>
          </Card>
        ))
      )}
      <p className="text-muted-foreground text-xs">Left for step 3: new / old / both decisions.</p>
    </div>
  )
}
