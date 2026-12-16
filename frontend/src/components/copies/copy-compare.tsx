import { Check } from 'lucide-react'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import type { Judgement, Video } from '@/api/models'
import { Thumbnail } from '@/components/thumbnail'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { factRows, mainRows } from './facts'

export interface CopyColumn {
  label: string
  video: Video
  /** A link to the video in the Library. */
  link?: boolean
  /** The button under this copy: keep it. */
  action?: ReactNode
}

interface CopyCompareProps {
  copies: CopyColumn[]
  /** The server's word on these copies, `best` in their order; null: nothing to mark yet. */
  judgement: Judgement | null
}

/**
 * Copies of one video side by side: a column each and a row per fact, so a fact lines up across
 * them however its values wrap. ✓ marks the best on a fact and "Suggested" the copy worth
 * keeping, both the server's, under the copy preference. It opens on what differs; Show all
 * details has the rest. On phones a row's label sits above its values, and more copies than fit
 * scroll sideways.
 */
export function CopyCompare({ copies, judgement }: CopyCompareProps) {
  const [all, setAll] = useState(false)
  const rows = factRows(copies.map((c) => c.video))
  const main = mainRows(rows)
  const shown = all ? rows : main
  return (
    <div className="flex flex-col gap-3">
      {judgement && judgement.suggested === null && <p className="text-muted-foreground text-sm">{judgement.why}.</p>}
      <div className="overflow-x-auto">
        <div
          role="table"
          aria-label="The copies compared"
          style={{ '--copies': copies.length } as CSSProperties}
          className="grid grid-cols-[repeat(var(--copies),minmax(8rem,1fr))] gap-x-3 gap-y-2 sm:grid-cols-[6.5rem_repeat(var(--copies),minmax(10rem,1fr))] sm:gap-y-1.5"
        >
          <div role="row" className="contents">
            <span role="cell" className="hidden sm:block" />
            {copies.map(({ label, video, link }) => {
              const suggested = judgement !== null && video.id !== null && judgement.suggested === video.id
              return (
                <div key={label} role="columnheader" className="flex min-w-0 flex-col gap-2 pb-1 text-left">
                  <span className="text-muted-foreground text-xs font-medium uppercase">{label}</span>
                  <Thumbnail video={video} className="w-full" />
                  <span className="text-sm font-medium break-all">{video.filename}</span>
                  {/* Under the name, so the thumbnails stay level. */}
                  {suggested && (
                    <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <Badge>Suggested</Badge>
                      {judgement.why}.
                    </span>
                  )}
                  {link && video.id != null && (
                    <Button
                      size="xs"
                      variant="link"
                      className="self-start px-0"
                      render={<Link to="/library" search={{ video: video.id }} />}
                    >
                      Open in the library
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
          {shown.map((row) => (
            <div key={row.label} role="row" className="contents text-xs">
              <span role="rowheader" className="text-muted-foreground col-span-full -mb-1.5 sm:col-span-1 sm:mb-0">
                {row.label}
              </span>
              {row.values.map((value, i) => {
                const best = row.fact !== undefined && (judgement?.best[i]?.includes(row.fact) ?? false)
                return (
                  // pre-line: the audio fact puts each track on a line of its own.
                  <span
                    key={copies[i]?.label}
                    role="cell"
                    className={cn('min-w-0 break-words whitespace-pre-line', best && 'font-medium')}
                  >
                    {value || '–'}
                    {best && (
                      <>
                        <Check className="text-primary ml-1 inline size-3 align-[-0.125em]" aria-hidden />
                        <span className="sr-only">(better)</span>
                      </>
                    )}
                  </span>
                )
              })}
            </div>
          ))}
          {copies.some((c) => c.action) && (
            <div role="row" className="contents">
              <span role="cell" className="hidden sm:block" />
              {copies.map((c) => (
                <div key={c.label} role="cell" className="min-w-0 pt-2">
                  {c.action}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {rows.length > main.length && (
        <Button type="button" variant="ghost" size="sm" className="-ml-2 self-start" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show only what differs' : 'Show all details'}
        </Button>
      )}
    </div>
  )
}
