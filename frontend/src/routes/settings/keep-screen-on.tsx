import { useMutation } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'

const keepScreenOnOf = (s: State) => s.keep_screen_on ?? false

/** Whether the screen of the Mac clipvault runs on stays on while something downloads. */
export function KeepScreenOnSwitch() {
  const live = useLiveSelect(keepScreenOnOf)
  const set = useMutation({ mutationFn: endpoints.setKeepScreenOn })
  return (
    <Field orientation="horizontal">
      <Switch
        id="keep-screen-on"
        checked={live ?? false}
        disabled={live === undefined || set.isPending}
        onCheckedChange={(on) => set.mutate(on)}
      />
      <FieldContent>
        <FieldLabel htmlFor="keep-screen-on">Keep the Mac's screen on while downloading</FieldLabel>
        <FieldDescription>
          The Mac clipvault runs on; it doesn't lock itself meanwhile either. Off, only its screen sleeps: downloads
          keep it awake anyway.
        </FieldDescription>
      </FieldContent>
    </Field>
  )
}
