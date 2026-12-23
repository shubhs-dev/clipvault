import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { DatabaseZap, HardDrive } from 'lucide-react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import type { CopyFacts, State, StorageMode } from '@/api/models'
import { useLiveSelect, usePending } from '@/api/queries'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DropWarning } from '@/components/pending/drop-warning'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { shortDate } from '@/lib/format'
import { diskProblem } from '@/lib/storage'

const conflictOf = (s: State) =>
  s.storage?.conflict
    ? { conflict: s.storage.conflict, resolving: s.storage.resolving, disk: s.library_disk ?? 'present' }
    : null

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** One copy's facts, side by side with the other's. */
function Facts({ label, facts }: { label: string; facts: CopyFacts }) {
  const by =
    facts.writer === 'disk'
      ? `worked on directly${facts.writer_host ? ` on ${facts.writer_host}` : ''}`
      : facts.writer === 'backup'
        ? `a backup${facts.writer_host ? ` from ${facts.writer_host}` : ''}`
        : 'written by an older clipvault'
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-xs">
      <p className="text-foreground font-medium">{label}</p>
      <p>
        {plural(facts.videos, 'video')} · {plural(facts.downloads, 'download')}
      </p>
      <p>{facts.last_change ? `Last change ${shortDate(facts.last_change)}` : 'No changes recorded'}</p>
      <p className="truncate">{by}</p>
    </div>
  )
}

/** The page-wide banner while this Mac's copy of the database and the disk's disagree: what
 * each holds, and a button to keep each (the other goes to the Trash). Nothing runs until then. */
export function StorageBanner() {
  const live = useLiveSelect(conflictOf)
  const keep = useMutation({
    mutationFn: ({ which, drop }: { which: StorageMode; drop: number[] }) => endpoints.keepCopy(which, drop),
    meta: { quiet: true },
  })
  // Only this Mac's copy has them. Shown before the disk's is kept, and confirmed by it; the
  // server asks again (through ConfirmDialog) when the list has changed since.
  const pending = usePending().data ?? []
  if (!live) return null
  const { conflict, resolving, disk } = live
  const away = diskProblem(disk)
  const button = (which: StorageMode) => (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="outline" disabled={!!away}>
          {which === 'mac' ? "Keep this Mac's" : "Keep the disk's"}
        </Button>
      }
      title={which === 'mac' ? "Keep this Mac's copy?" : "Keep the disk's copy?"}
      description={
        which === 'mac'
          ? "The disk's copy goes to the Trash, with whatever only it has, and a fresh backup of this Mac's takes its place."
          : "This Mac's copy goes to the Trash, with whatever only it has (downloads only it knows stop, and their partial files go to the Trash too)."
      }
      confirmLabel={which === 'mac' ? "Keep this Mac's" : "Keep the disk's"}
      destructive
      onConfirm={(drop) =>
        keep
          .mutateAsync({ which, drop: drop.length || which === 'mac' ? drop : pending.map((e) => e.id) })
          .then(() => toast.success('Kept; everything carries on'))
      }
    >
      {which === 'disk' && pending.length > 0 && <DropWarning edits={pending} />}
    </ConfirmDialog>
  )
  return (
    <div className="px-4 pt-4 md:px-6">
      <Alert variant="destructive" role="alert">
        <DatabaseZap />
        <AlertTitle>This Mac's copy of the database and the disk's disagree</AlertTitle>
        <AlertDescription className="flex flex-col gap-3">
          <p>
            {conflict.reason}. Downloads and encoding wait until you keep one; the other goes to the Trash. They're
            never merged.
          </p>
          <div className="text-muted-foreground grid grid-cols-2 gap-4">
            <Facts label="This Mac's copy" facts={conflict.mac} />
            <Facts label="The disk's copy" facts={conflict.disk} />
          </div>
          {resolving ? (
            <p className="text-foreground flex items-center gap-2">
              <Spinner />
              Keeping {resolving === 'mac' ? "this Mac's" : "the disk's"} copy…
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {button('mac')}
              {button('disk')}
              {away && <span className="text-xs">{away}</span>}
            </div>
          )}
        </AlertDescription>
      </Alert>
    </div>
  )
}

const awayOf = (s: State) => {
  const problem = diskProblem(s.library_disk)
  if (!problem) return null
  return {
    problem,
    onMac: s.storage?.mode === 'mac',
    folder: s.download_folder ?? null,
  }
}

/** While the library's disk is away: what still works on this page, and what waits for it. */
export function DiskAwayNotice({ page }: { page: 'library' | 'downloads' }) {
  const away = useLiveSelect(awayOf)
  if (!away) return null
  let text: string
  if (page === 'library') {
    text = away.onMac
      ? 'You can browse it from this Mac. Renames, the Trash and Review decisions are kept as pending edits, for you to apply once the disk is back; playing and merging need the disk.'
      : 'It reappears when the disk is connected again.'
  } else if (!away.onMac) {
    text = "Downloads wait for it. To keep downloading while it's away, keep the library on this Mac (Settings)."
  } else if (away.folder) {
    text = `New downloads go to ${away.folder}; move them into the library from Waiting once the disk is back.`
  } else {
    text = "Downloads wait for it. Set a folder on this Mac in Settings to keep downloading while it's away."
  }
  return (
    <Alert>
      <HardDrive />
      <AlertTitle>{away.problem}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        <p className="[overflow-wrap:anywhere]">{text}</p>
        {page === 'downloads' && (!away.onMac || !away.folder) && (
          <Button size="sm" variant="outline" render={<Link to="/settings" search={{ tab: 'library' }} />}>
            Open Settings
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}
