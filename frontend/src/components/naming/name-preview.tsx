import { Check, Copy, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { Draft } from '@/api/models'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface NamePreviewProps {
  draft: Draft | undefined
  /** Shown when the name is empty, e.g. "Named after the video's own title". */
  empty: string
  /** What follows the name (tags, the file's extension), when known; nothing otherwise: a
   * download's extension isn't known until it's downloaded. */
  ext?: string
  className?: string
}

/** "Will be saved as": the full file name the server built, large and copyable, its problems
 * under it, and the library videos it would duplicate. */
export function NamePreview({ draft, empty, ext = '', className }: NamePreviewProps) {
  const [copied, setCopied] = useState(false)
  const problems = draft?.stem ? draft.problems : []
  const sameAs = draft?.same_as ?? []
  const name = draft?.stem ? `${draft.stem}${ext}` : ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(name)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("Couldn't copy the name")
    }
  }

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <section
        aria-label="Will be saved as"
        className={cn('bg-muted/50 flex flex-col gap-1 rounded-lg border p-3', problems.length > 0 && 'border-destructive/50')}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs font-medium">Will be saved as</span>
          {name && (
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Copy the name" onClick={() => void copy()}>
              {copied ? <Check /> : <Copy />}
            </Button>
          )}
        </div>
        <output aria-live="polite" className={cn('font-mono text-base break-words', !name && 'text-muted-foreground font-sans text-sm')}>
          {name || empty}
        </output>
        {problems.length > 0 && (
          <ul className="text-destructive mt-1 list-disc pl-5 text-sm">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </section>
      {sameAs.length > 0 && (
        <Alert>
          <TriangleAlert />
          <AlertDescription>
            Already in the library as {sameAs.join(', ')}. clipvault will treat them as the same video and keep
            only the better copy. If they're different videos, change the title.
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
