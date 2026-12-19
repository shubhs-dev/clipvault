import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Controller, useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { DiskMeter } from '@/components/disk-meter'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'

const number = (max?: number) =>
  z
    .string()
    .refine((v) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0, 'Enter 0 or more.')
    .refine((v) => max === undefined || Number(v) <= max, `At most ${max}.`)

const schema = z
  .object({ lowPercent: number(100), lowGb: number(), criticalPercent: number(100), criticalGb: number() })
  .refine((v) => Number(v.criticalPercent) <= Number(v.lowPercent), {
    path: ['criticalPercent'],
    message: 'Critical must be below low.',
  })
  .refine((v) => Number(v.criticalGb) <= Number(v.lowGb), {
    path: ['criticalGb'],
    message: 'Critical must be below low.',
  })
type DiskValues = z.infer<typeof schema>
type Name = keyof DiskValues

const warnOf = (s: State) => s.disk?.warn

/** Free space on the library's disk (and the download folder's): the meter, and when it warns.
 * Warnings only: downloads and encodes never wait for space. */
export function DiskCard() {
  const warn = useLiveSelect(warnOf)
  const { control, handleSubmit } = useForm<DiskValues>({
    resolver: zodResolver(schema),
    values: warn && {
      lowPercent: String(warn.low_percent),
      lowGb: String(warn.low_gb),
      criticalPercent: String(warn.critical_percent),
      criticalGb: String(warn.critical_gb),
    },
  })
  const save = useMutation({
    mutationFn: endpoints.setDiskWarn,
    onSuccess: () => toast.success('Disk warnings saved'),
  })
  const input = (name: Name, label: string, unit: string) => (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className="gap-1">
          <FieldLabel htmlFor={`disk-${name}`}>{label}</FieldLabel>
          <InputGroup>
            <InputGroupInput
              {...field}
              value={field.value ?? ''}
              id={`disk-${name}`}
              type="number"
              inputMode="decimal"
              step="any"
              min={0}
              aria-invalid={fieldState.invalid}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>{unit}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          {fieldState.error && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>Disk space</CardTitle>
        <CardDescription>
          The sidebar shows the free space on the library's disk, amber when it runs low and red when it's almost full.
          It only warns: downloads and encodes keep going.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DiskMeter showLabel className="mb-6" />
        <form
          noValidate
          aria-label="Disk warnings"
          onSubmit={handleSubmit((v) =>
            save.mutate({
              low_percent: Number(v.lowPercent),
              low_gb: Number(v.lowGb),
              critical_percent: Number(v.criticalPercent),
              critical_gb: Number(v.criticalGb),
            }),
          )}
          className="flex flex-col gap-4"
        >
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <FieldSet>
              <FieldLegend variant="label">Low: under either</FieldLegend>
              {input('lowPercent', 'Percent free', '%')}
              {input('lowGb', 'Space free', 'GB')}
            </FieldSet>
            <FieldSet>
              <FieldLegend variant="label">Critical: under either</FieldLegend>
              {input('criticalPercent', 'Percent free', '%')}
              {input('criticalGb', 'Space free', 'GB')}
            </FieldSet>
          </FieldGroup>
          <Button type="submit" variant="outline" className="self-start" disabled={!warn || save.isPending}>
            Save
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
