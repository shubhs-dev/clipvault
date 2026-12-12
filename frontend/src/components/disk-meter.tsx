import { HardDrive } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { Progress } from '@/components/ui/progress'
import { diskSize } from '@/lib/format'
import { cn } from '@/lib/utils'

type Disk = NonNullable<State['disk']>['disks'][number]

const disksOf = (s: State) => s.disk?.disks ?? []

const LEVEL_TEXT: Record<Disk['level'], string> = {
  ok: '',
  low: 'Running low on space',
  critical: 'Almost out of space',
}

/** Used and free space on the disks clipvault writes to (the library's, and the download
 * folder's when it's elsewhere): a bar each, amber when low, red when critical. Warns only:
 * downloads and encodes keep running whatever it shows. */
export function DiskMeter({
  className,
  showLabel = false,
  onlyWarnings = false,
}: {
  className?: string
  showLabel?: boolean
  /** Only the disks that are low or critical (the phone's Library page). */
  onlyWarnings?: boolean
}) {
  const all = useLiveSelect(disksOf) ?? []
  const disks = all.filter((d) => !onlyWarnings || d.level !== 'ok')
  if (!disks.length) return null
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {disks.map((d) => (
        <DiskBar key={d.path} disk={d} showLabel={showLabel || all.length > 1} />
      ))}
    </div>
  )
}

function DiskBar({ disk, showLabel }: { disk: Disk; showLabel: boolean }) {
  const percent = disk.total > 0 ? (disk.used * 100) / disk.total : 0
  const text = `${diskSize(disk.free)} free of ${diskSize(disk.total)}`
  return (
    <Progress
      value={percent}
      aria-label={`${showLabel ? `${disk.label}: ` : ''}${text}`}
      aria-valuetext={`${text}${disk.level === 'ok' ? '' : ` — ${LEVEL_TEXT[disk.level].toLowerCase()}`}`}
      data-level={disk.level}
      className={cn(
        'gap-1 text-xs',
        disk.level === 'low' && '[&_[data-slot=progress-indicator]]:bg-warning',
        disk.level === 'critical' && '[&_[data-slot=progress-indicator]]:bg-destructive',
      )}
    >
      <div
        className={cn(
          'text-muted-foreground flex w-full items-center gap-1',
          disk.level === 'low' && 'text-warning',
          disk.level === 'critical' && 'text-destructive font-medium',
        )}
      >
        <HardDrive className="size-3 shrink-0" aria-hidden />
        <span className="truncate">
          {showLabel && <span className="text-foreground">{disk.label}: </span>}
          {text}
        </span>
      </div>
    </Progress>
  )
}

const LEVEL_RANK: Record<Disk['level'], number> = { ok: 0, low: 1, critical: 2 }

/** A toast the first time in this browser session that a disk turns low or critical (and
 * again if it gets worse), mounted once in the app shell. */
export function DiskWarnings() {
  const disks = useLiveSelect(disksOf)
  const warned = useRef(new Map<string, number>())
  useEffect(() => {
    for (const d of disks ?? []) {
      const rank = LEVEL_RANK[d.level]
      const key = `clipvault-disk-warned:${d.path}`
      const before = warned.current.get(d.path) ?? Number(sessionStorage.getItem(key) ?? 0)
      if (rank > before) {
        const message = `${LEVEL_TEXT[d.level]} on ${d.label}: ${diskSize(d.free)} free`
        const description = 'Downloads and encodes keep going; free some space to be safe.'
        if (d.level === 'critical') toast.error(message, { description })
        else toast.warning(message, { description })
      }
      warned.current.set(d.path, Math.max(rank, before))
      sessionStorage.setItem(key, String(Math.max(rank, before)))
    }
  }, [disks])
  return null
}
