import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Controller, useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { isSubmitShortcut, MOD_KEY } from '@/lib/shortcut'

const schema = z.object({
  urls: z
    .string()
    .transform((text) => text.split(/\s+/).filter(Boolean))
    .pipe(z.array(z.string()).min(1, 'Paste at least one link.')),
})

/** Many links at once: each one's title is fetched, then it waits in the queue to be named. */
export function BulkPaste() {
  const { control, handleSubmit, reset } = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { urls: '' },
  })
  const add = useMutation({
    mutationFn: endpoints.downloads.bulk,
    onSuccess: ({ added }) => {
      reset()
      toast.success(`${added} link${added === 1 ? '' : 's'} added; fetching their titles`)
    },
  })

  return (
    <Card className="pb-0">
      <CardContent>
        <form
          id="bulk-paste"
          onSubmit={handleSubmit(({ urls }) => add.mutate(urls))}
          onKeyDown={(e) => {
            if (!isSubmitShortcut(e)) return
            e.preventDefault()
            void handleSubmit(({ urls }) => add.mutate(urls))()
          }}
        >
          <Controller
            name="urls"
            control={control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="bulk-urls">Links</FieldLabel>
                <Textarea
                  {...field}
                  id="bulk-urls"
                  rows={6}
                  spellCheck={false}
                  placeholder={'https://…\nhttps://…'}
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  One per line. Each one's title is fetched, then it waits under Needs a name.
                </FieldDescription>
                {fieldState.error && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
        </form>
      </CardContent>
      {/* The same action bar as the one-link form. */}
      <CardFooter className="bg-muted justify-end gap-2 border-t py-3 [.border-t]:pt-3">
        <KbdGroup className="hidden md:inline-flex" aria-hidden>
          <Kbd>{MOD_KEY}</Kbd>
          <Kbd>Enter</Kbd>
        </KbdGroup>
        <Button type="submit" form="bulk-paste" aria-keyshortcuts="Control+Enter Meta+Enter" disabled={add.isPending}>
          Fetch titles
        </Button>
      </CardFooter>
    </Card>
  )
}
