import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { useLiveSelect } from '@/api/queries'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { autoRetryOf } from './state'

/** Whether a failed download goes back in the queue by itself. Kept on the server, so it's
 * the same on every device; the switch shows what the state stream reports. */
export function AutoRetrySwitch() {
  const live = useLiveSelect(autoRetryOf)
  const set = useMutation({
    mutationFn: endpoints.downloads.setAutoRetry,
    onSuccess: ({ failed }) => {
      if (failed) toast(`${failed} waiting to retry moved to Failed`)
    },
  })
  return (
    <div className="flex items-center gap-2">
      <Switch
        id="auto-retry"
        checked={live?.on ?? false}
        disabled={set.isPending}
        onCheckedChange={(on) => set.mutate(on)}
      />
      <Label htmlFor="auto-retry">Auto retry</Label>
    </div>
  )
}
