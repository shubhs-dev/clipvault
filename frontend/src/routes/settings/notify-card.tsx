import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useTellFinished } from '@/hooks/use-tell-finished'
import { setNotify, setNotifySound, useNotifySettings, type NotifySettings } from '@/lib/notify'

/** What the browser's own permission leaves of a notification, when that's not all of it. */
function limits({ on, permission }: NotifySettings): string | null {
  if (!on || permission === 'granted') return null
  const instead = 'clipvault shows a message on its own page instead.'
  if (permission === 'unsupported') return `This browser doesn't let clipvault show notifications: ${instead}`
  return `This browser is blocking clipvault's notifications: ${instead} Allow them in the browser's settings for this site.`
}

/** Whether this browser says so when the download queue finishes, and with a sound. */
export function NotifyCard() {
  const settings = useNotifySettings()
  const tell = useTellFinished()
  const limited = limits(settings)
  return (
    <Card>
      <CardHeader>
        <CardTitle>When the queue finishes</CardTitle>
        <CardDescription>
          For this browser only, while clipvault is open in a tab (it can be in the background).
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field orientation="horizontal">
          <Switch id="notify" checked={settings.on} onCheckedChange={(on) => void setNotify(on)} />
          <FieldContent>
            <FieldLabel htmlFor="notify">Notify me</FieldLabel>
            <FieldDescription>Once, when nothing is left downloading or queued.</FieldDescription>
            {limited && <FieldDescription role="status">{limited}</FieldDescription>}
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <Switch
            id="notify-sound"
            checked={settings.on && settings.sound}
            disabled={!settings.on}
            onCheckedChange={setNotifySound}
          />
          <FieldContent>
            <FieldLabel htmlFor="notify-sound">Play a sound</FieldLabel>
            <FieldDescription>
              After a reload, click anywhere on the page once so the browser allows it.
            </FieldDescription>
          </FieldContent>
        </Field>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          disabled={!settings.on}
          onClick={() => tell({ done: ['An example video'], failed: 0 })}
        >
          Try it
        </Button>
      </CardContent>
    </Card>
  )
}
