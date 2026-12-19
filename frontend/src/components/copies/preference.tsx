import { useMutation } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import type { CopyPreference, State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const CHOICES: { value: CopyPreference; label: string; description: string }[] = [
  {
    value: 'quality',
    label: 'Best quality',
    description: 'Higher resolution, frame rate and bitrate win, whatever the size.',
  },
  {
    value: 'size',
    label: 'Smaller files',
    description: 'The smallest file wins, down to 720p. Below that only when no copy is better.',
  },
]

const preferenceOf = (s: State) => s.copy_preference

/** The choice as the server holds it, which every open page follows, and a way to change it. */
function useCopyPreference() {
  const value = useLiveSelect(preferenceOf)
  const set = useMutation({ mutationFn: endpoints.setCopyPreference })
  // While a change is on its way, show it rather than the old one.
  return { value: set.isPending ? set.variables : value, choose: (next: CopyPreference) => set.mutate(next) }
}

/** Settings: both choices with what they mean. */
export function CopyPreferenceField() {
  const { value, choose } = useCopyPreference()
  if (!value) return null
  return (
    <RadioGroup
      aria-label="When comparing copies, prefer"
      value={value}
      onValueChange={(v) => choose(v as CopyPreference)}
    >
      {CHOICES.map((c) => (
        <Field key={c.value} orientation="horizontal">
          <RadioGroupItem value={c.value} id={`prefer-${c.value}`} />
          <FieldContent>
            <FieldLabel htmlFor={`prefer-${c.value}`}>{c.label}</FieldLabel>
            <FieldDescription>{c.description}</FieldDescription>
          </FieldContent>
        </Field>
      ))}
    </RadioGroup>
  )
}

/** The same choice where copies are compared. */
export function CopyPreferenceSelect() {
  const { value, choose } = useCopyPreference()
  if (!value) return null
  return (
    <Select items={CHOICES} value={value} onValueChange={(v) => v && choose(v)}>
      <SelectTrigger size="sm" aria-label="When comparing copies, prefer">
        <span className="text-muted-foreground hidden sm:inline">Prefer</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {CHOICES.map((c) => (
          <SelectItem key={c.value} value={c.value}>
            {c.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
