import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { AcceptedSpelling } from '@/api/models'
import { CollapsibleList } from '@/components/collapsible-list'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemTitle } from '@/components/ui/item'
import { Skeleton } from '@/components/ui/skeleton'

/** The naming clipvault remembers (accepted "did you mean" spellings, skipped title segments),
 * each forgettable. */
export function NamingCard() {
  const queryClient = useQueryClient()
  const { data, error, isPending } = useQuery({ queryKey: keys.remembered, queryFn: endpoints.remembered })
  // Every naming answer may change: invalidate them all (the list is among them).
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['name'] })
  const forgetSpelling = useMutation({
    mutationFn: (s: AcceptedSpelling) => endpoints.forgetSpelling(s.kind, s.text),
    onSuccess: refresh,
    onError: (e) => toast.error(`Couldn't forget it: ${e.message}`),
  })
  const forgetSkip = useMutation({
    mutationFn: (text: string) => endpoints.forgetSkip(text),
    onSuccess: refresh,
    onError: (e) => toast.error(`Couldn't forget it: ${e.message}`),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>What naming remembers</CardTitle>
        <CardDescription>What clipvault learnt while you named videos. Forget anything it got wrong.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : error ? (
          <p className="text-destructive text-sm">{error.message}</p>
        ) : (
          <>
            <section aria-labelledby="spellings-title" className="flex flex-col gap-2">
              <h3 id="spellings-title" className="text-sm font-medium">
                Spellings
              </h3>
              <p className="text-muted-foreground text-sm">
                "Did you mean" suggestions you took: the same text is spelt the library's way from then on, while the
                library has that name.
              </p>
              {data.spellings.length === 0 ? (
                <p className="text-muted-foreground text-sm italic">None yet.</p>
              ) : (
                <CollapsibleList
                  items={data.spellings}
                  label="Spellings"
                  filterText={(s) => `${s.text} ${s.spelling}`}
                  render={(s) => (
                    <Item key={`${s.kind}:${s.text}`} variant="outline" size="sm" role="listitem">
                      <ItemContent>
                        <ItemTitle className="flex-wrap">
                          <span>{s.text}</span>
                          <ArrowRight aria-label="becomes" className="text-muted-foreground size-3.5" />
                          <span>{s.spelling}</span>
                          <Badge variant="outline">{s.kind === 'people' ? 'person' : 'collection'}</Badge>
                        </ItemTitle>
                      </ItemContent>
                      <ItemActions>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Forget ${s.text}`}
                          disabled={forgetSpelling.isPending}
                          onClick={() => forgetSpelling.mutate(s)}
                        >
                          Forget
                        </Button>
                      </ItemActions>
                    </Item>
                  )}
                />
              )}
            </section>
            <section aria-labelledby="skips-title" className="flex flex-col gap-2">
              <h3 id="skips-title" className="text-sm font-medium">
                Skipped parts of titles
              </h3>
              <p className="text-muted-foreground text-sm">
                Parts of page titles you skipped ("Official Video", a channel's name): they're skipped next time, and left
                out of people and collections the browser extension sends.
              </p>
              {data.skips.length === 0 ? (
                <p className="text-muted-foreground text-sm italic">None yet.</p>
              ) : (
                <CollapsibleList
                  items={data.skips}
                  label="Skipped parts of titles"
                  filterText={(text) => text}
                  render={(text) => (
                    <Item key={text} variant="outline" size="sm" role="listitem">
                      <ItemContent>
                        <ItemTitle>{text}</ItemTitle>
                      </ItemContent>
                      <ItemActions>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Forget ${text}`}
                          disabled={forgetSkip.isPending}
                          onClick={() => forgetSkip.mutate(text)}
                        >
                          Forget
                        </Button>
                      </ItemActions>
                    </Item>
                  )}
                />
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}
