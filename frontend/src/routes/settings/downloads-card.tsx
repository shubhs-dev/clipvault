import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { AutoRetrySwitch } from '@/routes/downloads/auto-retry'
import { SpeedLimit } from '@/routes/downloads/speed-limit'
import { KeepScreenOnSwitch } from './keep-screen-on'

/** The settings every download shares; the first two are also above the Downloads page's tabs. */
export function DownloadsCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Every download</CardTitle>
        <CardDescription>The speed limit and auto retry are also at the top of the Downloads page.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <SpeedLimit />
        <AutoRetrySwitch />
        <KeepScreenOnSwitch />
      </CardContent>
    </Card>
  )
}
