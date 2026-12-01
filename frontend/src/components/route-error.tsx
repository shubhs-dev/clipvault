import { useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/** A page that couldn't load. Usually clipvault didn't answer the login check: it isn't
 * running, or the Mac is asleep or off the network (a failed fetch is a TypeError; through
 * the dev proxy, a 502). */
export function RouteError({ error }: ErrorComponentProps) {
  const router = useRouter()
  const message = error instanceof Error ? error.message : String(error)
  const unreachable = error instanceof TypeError || (error instanceof ApiError && error.status >= 500)
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{unreachable ? "Can't reach clipvault" : 'Something went wrong'}</CardTitle>
          <CardDescription className="break-words">
            {unreachable ? `Is it running on the Mac, and is the Mac awake and online? (${message})` : message}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={() => void router.invalidate()}>Try again</Button>
        </CardContent>
      </Card>
    </div>
  )
}
