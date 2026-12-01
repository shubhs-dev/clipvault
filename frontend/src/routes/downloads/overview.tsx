import { useEffect } from 'react'
import type { Overall, Pipeline } from '@/api/models'
import { useOverall, usePipeline } from '@/api/queries'
import { Progress } from '@/components/ui/progress'
import { humanRate, humanTimeLeft } from '@/lib/format'
import { batchPercent } from './state'

function downloadsLine(o: Overall): string {
  const parts = [
    o.total > 0 && `${o.done} of ${o.total} done`,
    o.running > 0 && `${o.running} downloading`,
    o.queued > 0 && `${o.queued} queued`,
    o.failed > 0 && `${o.failed} failed`,
    o.naming > 0 && `${o.naming} to name`,
  ].filter(Boolean)
  return parts.join(' · ') || 'Nothing queued'
}

function encodingLine(p: Pipeline, percent: number | null): string {
  const cur = p.current
  if (!cur || percent === null) return p.state.replace('_', ' ')
  const total = Math.max(p.batch_total, 1)
  let text = total > 1 ? `file ${p.batch_done + 1} of ${total}` : '1 file'
  text += cur.step === 'encoding' ? ` · ${percent.toFixed(0)}%` : ' · checking'
  if (p.paused) text += ' · pausing after this file'
  if (cur.eta != null) text += ` · ${humanTimeLeft(cur.eta)} left`
  return text
}

/** Downloads and encoding at a glance, also in the tab's title. */
export function Overview() {
  const overall = useOverall()
  const pipeline = usePipeline()
  const encoding = pipeline ? batchPercent(pipeline) : null
  const downloading = overall !== undefined && overall.running > 0

  const title = downloading
    ? `clipvault · ${Math.round(overall.percent)}%`
    : encoding !== null
      ? `clipvault · encoding ${Math.round(encoding)}%`
      : 'clipvault'
  useEffect(() => {
    document.title = title
    return () => {
      document.title = 'clipvault'
    }
  }, [title])

  if (overall === undefined) return null
  return (
    <div className="grid gap-3 sm:grid-cols-2" aria-live="polite">
      <Line label="Downloads" text={downloadsLine(overall)} extra={humanRate(overall.speed)} value={overall.percent} />
      {pipeline && (
        <Line label="Encoding" text={encodingLine(pipeline, encoding)} value={encoding ?? 0} />
      )}
    </div>
  )
}

function Line({ label, text, extra, value }: { label: string; text: string; extra?: string; value: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">{text}</span>
        {extra && <span className="text-muted-foreground tabular-nums">{extra}</span>}
      </div>
      <Progress value={value} aria-label={label} />
    </div>
  )
}
