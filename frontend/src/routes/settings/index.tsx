import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { AcceptedSpelling } from '@/api/models'
import { PageBody, PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { setReplaceChoice, useReplaceChoice, type ReplaceChoice } from '@/lib/replace-choice'

/**
 * What clipvault has learnt or keeps, in one place: the naming it remembers (accepted "did you
 * mean" spellings, skipped title segments), each forgettable; this browser's answer for a link
 * that arrives while the add form is busy; and which clipvault and folders this is. The
 * download speed cap and auto retry stay on the Downloads page, where they're used.
 */
export function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <PageBody className="mx-auto w-full max-w-3xl">
        <NamingCard />
        <AddCard />
        <AboutCard />
      </PageBody>
    </>
  )
}

function NamingCard() {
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
        <CardTitle>Naming</CardTitle>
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
                <ItemGroup role="list" aria-label="Spellings" className="gap-2">
                  {data.spellings.map((s) => (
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
                  ))}
                </ItemGroup>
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
                <ItemGroup role="list" aria-label="Skipped parts of titles" className="gap-2">
                  {data.skips.map((text) => (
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
                  ))}
                </ItemGroup>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}

const CHOICE_ITEMS: { value: ReplaceChoice; label: string }[] = [
  { value: 'ask', label: 'Ask each time' },
  { value: 'replace', label: 'Replace the form' },
  { value: 'keep', label: 'Keep the form' },
]

function AddCard() {
  const choice = useReplaceChoice()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Add</CardTitle>
      </CardHeader>
      <CardContent>
        <Field>
          <FieldLabel htmlFor="replace-choice">A link from the browser while the form holds another</FieldLabel>
          <Select
            items={CHOICE_ITEMS}
            value={choice}
            onValueChange={(v) => {
              if (v) setReplaceChoice(v)
            }}
          >
            <SelectTrigger id="replace-choice" className="w-full sm:w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHOICE_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>For this browser. Keeping the form drops the link that came in.</FieldDescription>
        </Field>
      </CardContent>
    </Card>
  )
}

function AboutCard() {
  const { data } = useQuery({ queryKey: keys.about, queryFn: endpoints.about, staleTime: Infinity })
  const rows: [string, string | undefined][] = [
    ['Version', data?.version],
    ['Library', data?.library],
    ['Settings folder', data?.config_dir],
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>About</CardTitle>
        <CardDescription>
          Update on the Mac with <code>clipvault -u</code>, then restart clipvault.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 font-mono break-all">{value ?? <Skeleton className="h-4 w-40" />}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}
