import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, X } from 'lucide-react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import { CollapsibleList } from '@/components/collapsible-list'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { Textarea } from '@/components/ui/textarea'

const schema = z.object({
  site: z.string().trim().min(1, 'Enter a site, like youtube.com, or paste a link.'),
  options: z.string().trim().min(1, 'Enter at least one option, like --format best.'),
})
type OptionValues = z.infer<typeof schema>

const EMPTY: OptionValues = { site: '', options: '' }

/** The owner's own yt-dlp options for a site, on top of clipvault's. The server checks them
 * (`/api/settings/ytdlp`) and keeps them in config.json. */
export function YtdlpCard() {
  const queryClient = useQueryClient()
  const { data } = useQuery({ queryKey: keys.ytdlpOptions, queryFn: endpoints.ytdlpOptions })
  const onSuccess = (saved: Awaited<ReturnType<typeof endpoints.setYtdlpOptions>>) =>
    queryClient.setQueryData(keys.ytdlpOptions, saved)
  const remove = useMutation({ mutationFn: endpoints.setYtdlpOptions, onSuccess })
  const set = useMutation({
    mutationFn: endpoints.setYtdlpOptions,
    // A refusal belongs beside the options, not in a toast.
    meta: { quiet: true },
    onSuccess,
  })
  const { control, handleSubmit, reset, setError, setFocus } = useForm<OptionValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
  })
  if (!data) return null
  const sites = Object.entries(data.sites).sort(([a], [b]) => a.localeCompare(b))
  const save = handleSubmit((values) =>
    set.mutate(values, {
      onSuccess: () => reset(EMPTY),
      onError: (error) => setError('options', { message: error.message }),
    }),
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>yt-dlp options per site</CardTitle>
        <CardDescription>
          Added to clipvault's own options for that site's downloads and titles, from the next one that starts. Retry a
          failed download to use them.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {sites.length === 0 ? (
          <p className="text-muted-foreground text-sm italic">None: every site gets clipvault's own.</p>
        ) : (
          <CollapsibleList
            items={sites}
            label="Sites with options"
            filterText={([site, options]) => `${site} ${options}`}
            render={([site, options]) => (
              <Item key={site} variant="outline" size="sm" role="listitem">
                <ItemContent className="min-w-0">
                  <ItemTitle>{site}</ItemTitle>
                  <ItemDescription className="line-clamp-none font-mono break-all whitespace-pre-wrap">
                    {options}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Edit ${site}'s options`}
                    onClick={() => {
                      reset({ site, options })
                      setFocus('options')
                    }}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${site}'s options`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate({ site, options: '' })}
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
          aria-label="Set a site's options"
          className="flex flex-col gap-4"
          onSubmit={(e) => void save(e)}
        >
          <Controller
            name="site"
            control={control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="ytdlp-site">Site</FieldLabel>
                <Input
                  {...field}
                  id="ytdlp-site"
                  placeholder="youtube.com"
                  spellCheck={false}
                  autoCapitalize="none"
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  Covers its subdomains too. Saving a site that's already listed replaces its options.
                </FieldDescription>
                {fieldState.error && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
          <Controller
            name="options"
            control={control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="ytdlp-options">Options</FieldLabel>
                <Textarea
                  {...field}
                  id="ytdlp-options"
                  placeholder={'--format "bv*[height<=1080]+ba/b"\n--retries 20'}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="font-mono"
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  As on a command line, on one line or several. Options that run other programs, or that clipvault
                  depends on, are refused.
                </FieldDescription>
                {fieldState.error && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
          <Button type="submit" variant="outline" className="self-start" disabled={set.isPending}>
            {set.isPending ? 'Checking…' : 'Save'}
          </Button>
        </form>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">What clipvault runs</p>
          <p className="text-muted-foreground font-mono text-xs break-all">{data.command}</p>
          <p className="text-muted-foreground text-sm">A site's options go right after “yt-dlp”.</p>
        </div>
      </CardContent>
    </Card>
  )
}
