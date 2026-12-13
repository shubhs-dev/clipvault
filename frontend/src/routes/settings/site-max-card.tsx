import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { CollapsibleList } from '@/components/collapsible-list'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Item, ItemActions, ItemContent, ItemTitle } from '@/components/ui/item'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const COUNTS = Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} at once` }))

const schema = z.object({
  site: z.string().trim().min(1, 'Enter a site, like youtube.com, or paste a link.'),
  max: z.string(),
})
type SiteValues = z.infer<typeof schema>

const siteMaxOf = (s: State) => ({ max: s.pace.site_max ?? 3, sites: s.pace.site_maxes ?? {} })

/** The most downloads at once from one site, and exceptions per site. Kept on the server
 * (config.json); the lanes apply it to the next download that starts. */
export function SiteMaxCard() {
  const live = useLiveSelect(siteMaxOf)
  const set = useMutation({ mutationFn: endpoints.setSiteMax })
  const { control, handleSubmit, reset } = useForm<SiteValues>({
    resolver: zodResolver(schema),
    defaultValues: { site: '', max: '1' },
  })
  if (!live) return null
  const sites = Object.entries(live.sites).sort(([a], [b]) => a.localeCompare(b))
  return (
    <Card>
      <CardHeader>
        <CardTitle>Downloads per site</CardTitle>
        <CardDescription>
          Each site's downloads wait in a line of their own, so a slow site never holds up a fast one. A site that holds
          each download back gets slots beside the others. A site's own count can also be set beside its downloads, on
          the Downloads page.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Field orientation="horizontal" className="w-auto items-center">
          <FieldLabel htmlFor="site-max" className="whitespace-nowrap">
            From one site
          </FieldLabel>
          <Select
            items={COUNTS}
            value={String(live.max)}
            onValueChange={(v) => v && set.mutate({ max: Number(v) })}
            disabled={set.isPending}
          >
            <SelectTrigger id="site-max" className="min-w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COUNTS.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <section aria-labelledby="site-max-exceptions" className="flex flex-col gap-3">
          <h3 id="site-max-exceptions" className="text-sm font-medium">
            Exceptions
          </h3>
          {sites.length === 0 ? (
            <p className="text-muted-foreground text-sm italic">None: every site gets {live.max} at once.</p>
          ) : (
            <CollapsibleList
              items={sites}
              label="Exceptions"
              filterText={([site]) => site}
              render={([site, max]) => (
                <Item key={site} variant="outline" size="sm" role="listitem">
                  <ItemContent>
                    <ItemTitle>
                      {site} · {max} at once
                    </ItemTitle>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Drop ${site}'s exception`}
                      disabled={set.isPending}
                      onClick={() => set.mutate({ site, max: null })}
                    >
                      <X />
                    </Button>
                  </ItemActions>
                </Item>
              )}
            />
          )}
          <form
            noValidate
            aria-label="Add an exception"
            className="flex flex-wrap items-start gap-2"
            onSubmit={handleSubmit((v) =>
              set.mutate({ site: v.site, max: Number(v.max) }, { onSuccess: () => reset({ site: '', max: v.max }) }),
            )}
          >
            <Controller
              name="site"
              control={control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid} className="w-auto min-w-48 flex-1 gap-1">
                  <Input
                    {...field}
                    aria-label="Site"
                    placeholder="youtube.com"
                    spellCheck={false}
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.error && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
            <Controller
              name="max"
              control={control}
              render={({ field }) => (
                <Select items={COUNTS} value={field.value} onValueChange={(v) => v && field.onChange(v)}>
                  <SelectTrigger aria-label="At once" className="min-w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COUNTS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <Button type="submit" variant="outline" disabled={set.isPending}>
              Add
            </Button>
          </form>
          <FieldDescription>A pasted link stands for its site; www. is left out.</FieldDescription>
        </section>
      </CardContent>
    </Card>
  )
}
