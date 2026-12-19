import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { paceLine } from './state'

const NONE = 'none'
const CUSTOM = 'custom'
const PRESETS = [1, 2, 5, 10]
const ITEMS = [
  { value: NONE, label: 'No limit' },
  ...PRESETS.map((n) => ({ value: String(n), label: `${n} MB/s` })),
  { value: CUSTOM, label: 'Custom…' },
]

const pace = (state: State) => state.pace

const schema = z.object({
  limit: z
    .string()
    .refine((v) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) > 0, 'Enter a speed above 0 MB/s.'),
})
type CustomValues = z.infer<typeof schema>

/** The cap on total download speed, and how many downloads run at once under it. The page
 * shows what the server reports: a choice only calls the route, the new `pace` comes back
 * through the state stream. */
export function SpeedLimit() {
  const live = useLiveSelect(pace)
  const [customOpen, setCustomOpen] = useState(false)
  const set = useMutation({ mutationFn: endpoints.downloads.setLimit })

  const limit = live?.limit_mbps ?? null
  const isPreset = limit !== null && PRESETS.includes(limit)
  // The field shows the cap the server holds when it is a custom one.
  const { control, handleSubmit, reset } = useForm<CustomValues>({
    resolver: zodResolver(schema),
    values: { limit: limit !== null && !isPreset ? String(limit) : '' },
  })

  if (!live) return null
  const selected = customOpen || (limit !== null && !isPreset) ? CUSTOM : limit === null ? NONE : String(limit)

  function choose(next: string | null) {
    if (next === null) return
    if (next === CUSTOM) {
      reset()
      setCustomOpen(true)
      return
    }
    setCustomOpen(false)
    set.mutate(next === NONE ? null : Number(next))
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-4">
      <div className="flex flex-wrap items-start gap-2">
        <Field orientation="horizontal" className="w-auto items-center">
          <FieldLabel htmlFor="speed-limit" className="whitespace-nowrap text-muted-foreground">
            Speed limit
          </FieldLabel>
          <Select items={ITEMS} value={selected} onValueChange={choose} disabled={set.isPending}>
            <SelectTrigger id="speed-limit" className="min-w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {selected === CUSTOM && (
          <form
            noValidate
            onSubmit={handleSubmit(({ limit: typed }) => {
              setCustomOpen(false)
              set.mutate(Number(typed))
            })}
          >
            <Controller
              name="limit"
              control={control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid} className="w-auto gap-1">
                  <InputGroup className="w-44">
                    <InputGroupInput
                      {...field}
                      id="speed-limit-custom"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      aria-label="Custom speed limit in MB/s"
                      aria-invalid={fieldState.invalid}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>MB/s</InputGroupText>
                      <InputGroupButton type="submit" variant="default" disabled={set.isPending}>
                        Set
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                  {fieldState.error && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          </form>
        )}
      </div>
      <p className="text-sm text-muted-foreground sm:pt-1.5" data-testid="pace-line">
        {paceLine(live)}
      </p>
    </div>
  )
}
