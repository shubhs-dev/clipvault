import { useQuery } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/** Which clipvault this is, and the folders it uses. */
export function AboutCard() {
  const { data } = useQuery({ queryKey: keys.about, queryFn: endpoints.about, staleTime: Infinity })
  const rows: [string, string | undefined][] = [
    ['Version', data?.version],
    ['Library', data?.library],
    ['Settings folder', data?.config_dir],
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>About</CardTitle>
        <CardDescription>
          Update on the Mac with <code>clipvault -u</code>, then restart clipvault.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 font-mono break-all">{value ?? <Skeleton className="h-4 w-40" />}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}
