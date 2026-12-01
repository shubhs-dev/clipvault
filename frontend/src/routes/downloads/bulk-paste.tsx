import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { Controller, useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'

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
    <Card size="sm">
      <CardContent>
        <Collapsible>
          <CollapsibleTrigger render={<Button variant="ghost" className="w-full justify-between" />}>
            Paste many links
            <ChevronDown className="transition-transform in-data-[panel-open]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <form onSubmit={handleSubmit(({ urls }) => add.mutate(urls))} className="flex flex-col gap-3 pt-3">
              <Controller
                name="urls"
                control={control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="bulk-urls">Links</FieldLabel>
                    <Textarea
                      {...field}
                      id="bulk-urls"
                      rows={4}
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
              <Button type="submit" variant="secondary" disabled={add.isPending} className="self-start">
                Fetch titles
              </Button>
            </form>
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  )
}
