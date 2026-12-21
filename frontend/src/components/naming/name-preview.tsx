import { Check, Copy, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { Draft, InProgress } from '@/api/models'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { STAGE_TEXT } from '@/lib/in-progress'
import { cn } from '@/lib/utils'

interface NamePreviewProps {
  draft: Draft | undefined
  /** Shown when the name is empty, e.g. "Named after the video's own title". */
  empty: string
  /** What follows the name (tags, the file's extension), when known; nothing otherwise: a
   * download's extension isn't known until it's downloaded. */
  ext?: string
  /** "large": the name as the page's headline, for the last look before saving. "bar": one or
   * two lines for an action bar, without the warnings (the form shows `NameWarnings` itself). */
  size?: 'default' | 'large' | 'bar'
  /** The server also compared the tidied name (a download: `fill_download`). */
  tidied?: boolean
  className?: string
}

/** "Will be saved as": the full file name the server built, large and copyable, its problems
 * under it, and the library videos it would duplicate. */
export function NamePreview({ draft, empty, ext = '', size = 'default', tidied, className }: NamePreviewProps) {
  const [copied, setCopied] = useState(false)
  const problems = draft?.stem ? draft.problems : []
  const bar = size === 'bar'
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

  const copyButton = name && (
    <Button type="button" variant="ghost" size="icon-xs" aria-label="Copy the name" onClick={() => void copy()}>
      {copied ? <Check /> : <Copy />}
    </Button>
  )

  if (bar) {
    // The name stays in view while the form scrolls, and adding pills above it moves nothing.
    return (
      <section aria-label="Will be saved as" className={cn('flex min-w-0 flex-col gap-0.5', className)}>
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <span className="text-muted-foreground block text-xs font-medium">Will be saved as</span>
            <output
              aria-live="polite"
              title={name || undefined}
              className={cn(
                'line-clamp-3 font-mono text-sm md:line-clamp-2 font-semibold break-words sm:text-base',
                !name && 'text-muted-foreground font-sans font-normal sm:text-sm',
              )}
            >
              {name || empty}
            </output>
          </div>
          {copyButton}
        </div>
        <FieldError errors={problems.map((message) => ({ message }))} />
      </section>
    )
  }

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <section
        aria-label="Will be saved as"
        className={cn(
          'bg-muted/50 flex flex-col gap-1 rounded-lg border p-3',
          size === 'large' && 'gap-2 p-4 sm:p-5',
          problems.length > 0 && 'border-destructive/50',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs font-medium">Will be saved as</span>
          {copyButton}
        </div>
        <output
          aria-live="polite"
          className={cn(
            'font-mono break-words',
            size === 'large' ? 'text-xl font-semibold sm:text-3xl' : 'text-base',
            !name && 'text-muted-foreground font-sans text-sm font-normal sm:text-sm',
          )}
        >
          {name || empty}
        </output>
        <FieldError className="mt-1" errors={problems.map((message) => ({ message }))} />
      </section>
      <NameWarnings draft={draft} tidied={tidied} />
    </div>
  )
}

/** The library videos a name would duplicate, those that could be the same video, and those on their way in under it. */
export function NameWarnings({ draft, tidied, className }: Pick<NamePreviewProps, 'draft' | 'tidied' | 'className'>) {
  const sameAs = draft?.same_as ?? []
  const similar = draft?.similar ?? []
  const onTheWay = draft?.on_the_way ?? []
  if (!sameAs.length && !similar.length && !onTheWay.length) return null
  const how = tidied ? ' (names are compared as typed and tidied: no dates, skipped text or people in the title)' : ''
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {sameAs.length > 0 && (
        <Alert>
          <TriangleAlert />
          <AlertDescription>
            Already in the library as {sameAs.join(', ')}
            {how}. clipvault will treat them as the same video and keep only the better copy. If they're different
            videos, change the title.
          </AlertDescription>
        </Alert>
      )}
      {similar.length > 0 && (
        <Alert>
          <TriangleAlert />
          <AlertDescription>
            Possibly in the library already, as {similar.slice(0, 3).join(', ')}
            {similar.length > 3 && ` and ${similar.length - 3} more`}. The names aren't quite the same, so clipvault
            won't compare the two by name: check before you download it again.
          </AlertDescription>
        </Alert>
      )}
      {onTheWay.length > 0 && (
        <Alert>
          <TriangleAlert />
          <AlertDescription>
            On its way into the library already ({onTheWay.map(describe).join('; ')}){how}. Once both are in, clipvault
            will keep only the better copy. If they're different videos, change the title.
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

function describe(item: InProgress): string {
  return `${item.name}, ${STAGE_TEXT[item.stage]}`
}
