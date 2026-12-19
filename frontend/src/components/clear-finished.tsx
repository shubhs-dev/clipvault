import { BrushCleaning } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Hint } from '@/components/hint'
import { Button } from '@/components/ui/button'
import { groupDownloads } from '@/routes/downloads/state'

// What /api/clear removes: finished downloads, results that didn't fail, and merges that are
// done, stopped or discarded (a failed or unverified merge, and any queued or running, stay).
const CLEARABLE_MERGES = ['done', 'stopped', 'discarded']

const clearable = (s: State) => ({
  downloads: groupDownloads(s).done.length,
  results: s.pipeline?.recent.filter((r) => r.status !== 'failed').length ?? 0,
  merges: s.pipeline?.merges.filter((m) => CLEARABLE_MERGES.includes(m.state)).length ?? 0,
})

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "Clear 4 downloads, 7 encoding results and 1 merge" (zero counts left out). */
function clearSummary(c: { downloads: number; results: number; merges: number }) {
  const parts = [
    c.downloads && plural(c.downloads, 'download'),
    c.results && plural(c.results, 'encoding result'),
    c.merges && plural(c.merges, 'merge'),
  ].filter(Boolean) as string[]
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return `Clear ${list}?`
}

/** The sidebar's Clear button: one confirm, then finished downloads, encoding results and
 * merges go; anything failed stays. */
export function ClearFinishedButton() {
  const counts = useLiveSelect(clearable)
  const [open, setOpen] = useState(false)
  const total = counts ? counts.downloads + counts.results + counts.merges : 0
  const label = total === 0 ? 'Nothing to clear' : 'Clear all finished'
  return (
    <>
      {/* A disabled button gets no pointer events, so its tooltip sits on a wrapper. */}
      <Hint label={total === 0 ? 'Nothing to clear' : 'Clear all finished'} side="right">
        <span className="inline-flex shrink-0" tabIndex={total === 0 ? 0 : undefined}>
          <Button
            variant="secondary"
            size="icon"
            aria-label={label}
            disabled={total === 0}
            onClick={() => setOpen(true)}
          >
            <BrushCleaning />
          </Button>
        </span>
      </Hint>
      {counts && (
        <ConfirmDialog
          open={open && total > 0}
          onOpenChange={setOpen}
          title="Clear all finished?"
          description={`${clearSummary(counts)} Failed items are kept.`}
          confirmLabel="Clear"
          onConfirm={async () => {
            const done = await endpoints.clearFinished()
            toast.success(`Cleared ${done.downloads + done.results + done.merges} finished`)
          }}
        />
      )}
    </>
  )
}
