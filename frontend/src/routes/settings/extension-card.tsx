import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { shortDate } from '@/lib/format'

/** The token Clipper checks pages with (`/api/check`): made here, shown once, pasted into
 * the extension's options; a new one or Revoke ends the old one. */
export function ExtensionCard() {
  const queryClient = useQueryClient()
  const { data } = useQuery({ queryKey: keys.extensionToken, queryFn: endpoints.extensionToken })
  // The token just made: only this page ever sees it.
  const [shown, setShown] = useState<string | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.extensionToken })
  const create = useMutation({
    mutationFn: endpoints.newExtensionToken,
    onSuccess: (made) => {
      setShown(made.token)
      void refresh()
    },
  })
  const revoke = useMutation({
    mutationFn: endpoints.revokeExtensionToken,
    onSuccess: () => {
      setShown(null)
      void refresh()
    },
  })
  const copy = async () => {
    if (!shown) return
    try {
      await navigator.clipboard.writeText(shown)
      toast.success('Token copied')
    } catch {
      toast.error("Couldn't copy the token; select it and copy it yourself")
    }
  }
  const created = data?.created

  return (
    <Card>
      <CardHeader>
        <CardTitle>Browser extension</CardTitle>
        <CardDescription>
          Clipper checks the video you're looking at against clipvault (in the library, downloaded before, in the queue)
          with a token of its own. It can only ask; it can't add, rename or delete anything. One token covers every
          library you run on this Mac.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm">
          {created === undefined
            ? '…'
            : created === null
              ? 'No token: the extension can only send links.'
              : `A token is set${created ? `, made ${shortDate(created)}` : ''}.`}
        </p>
        {shown && (
          <Field>
            <FieldLabel htmlFor="extension-token">New token</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="extension-token"
                readOnly
                value={shown}
                className="font-mono"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Copy the token"
                onClick={() => void copy()}
              >
                <Copy />
              </Button>
            </div>
            <FieldDescription>
              Paste it into Clipper's settings. It isn't shown again: if it's lost, make a new one.
            </FieldDescription>
          </Field>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={create.isPending} onClick={() => create.mutate()}>
            {created ? 'Make a new token' : 'Make a token'}
          </Button>
          {created !== null && created !== undefined && (
            <Button type="button" variant="ghost" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
              Revoke
            </Button>
          )}
        </div>
        {created && (
          <p className="text-muted-foreground text-sm">
            A new token or Revoke stops the current one working, for all your libraries.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
