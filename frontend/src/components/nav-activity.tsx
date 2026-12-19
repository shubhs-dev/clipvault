import { useEffect } from 'react'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { downloadActivity, encodingActivity, tabTitle } from '@/lib/activity'
import { cn } from '@/lib/utils'

/** The downloads' progress under the sidebar's Downloads item (hidden while the sidebar is
 * collapsed to icons); nothing while idle. */
export function DownloadsSummary() {
  const a = useLiveSelect(downloadActivity)
  if (!a) return null
  return (
    <Summary label="Downloads" percent={a.percent}>
      {a.line && <span>{a.line}</span>}
      {a.hint && <span className="text-foreground">{a.hint}</span>}
    </Summary>
  )
}

/** The encoder's progress under the sidebar's Encoding item; nothing while it just watches. */
export function EncodingSummary() {
  const a = useLiveSelect(encodingActivity)
  if (!a) return null
  return (
    <Summary label="Encoding" percent={a.percent}>
      <span className={cn(a.problem && 'text-destructive')}>
        {a.percent !== null && `${a.percent}% · `}
        {a.line}
      </span>
    </Summary>
  )
}

function Summary({ label, percent, children }: { label: string; percent: number | null; children: React.ReactNode }) {
  return (
    <div
      className="text-muted-foreground flex flex-col gap-1 pt-0.5 pr-2 pb-1.5 pl-8 text-xs tabular-nums group-data-[collapsible=icon]:hidden"
      data-testid={`${label.toLowerCase()}-summary`}
    >
      {percent !== null && <Progress value={percent} aria-label={`${label}: overall progress`} />}
      {children}
    </div>
  )
}

/** A small percent (or count) on the bottom nav's Downloads and Encoding icons. */
export function ActivityBadge({ page }: { page: 'downloads' | 'encoding' }) {
  const text = useLiveSelect(page === 'downloads' ? downloadsBadge : encodingBadge)
  if (!text) return null
  return (
    <Badge variant="secondary" className="absolute top-0.5 left-1/2 ml-2 h-4 px-1 text-[10px] tabular-nums">
      {text}
    </Badge>
  )
}

const downloadsBadge = (state: State): string => {
  const a = downloadActivity(state)
  if (a?.percent != null) return `${a.percent}%`
  return state.overall.naming > 0 ? String(state.overall.naming) : ''
}
const encodingBadge = (state: State): string => {
  const a = encodingActivity(state)
  return a?.percent != null ? `${a.percent}%` : ''
}

/** Keeps the tab's title on the downloads' or the encode's percent; renders nothing. */
export function TabTitle() {
  const title = useLiveSelect(tabTitle) ?? 'clipvault'
  useEffect(() => {
    document.title = title
    return () => {
      document.title = 'clipvault'
    }
  }, [title])
  return null
}
