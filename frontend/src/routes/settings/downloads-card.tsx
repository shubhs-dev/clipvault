import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { AutoRetrySwitch } from '@/routes/downloads/auto-retry'
import { SpeedLimit } from '@/routes/downloads/speed-limit'

/** The settings every download shares; the same controls as above the Downloads page's tabs. */
export function DownloadsCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Every download</CardTitle>
        <CardDescription>Also at the top of the Downloads page.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <SpeedLimit />
        <AutoRetrySwitch />
      </CardContent>
    </Card>
  )
}
