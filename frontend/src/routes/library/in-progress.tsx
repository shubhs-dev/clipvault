import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowDown } from 'lucide-react'
import { useState } from 'react'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { InProgress, State } from '@/api/models'
import { useLiveState } from '@/api/queries'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer'
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { useIsPhone } from '@/hooks/use-phone'
import { CollapsibleList } from '@/components/collapsible-list'
import { Item, ItemContent, ItemTitle } from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { STAGE_TEXT } from '@/lib/in-progress'

/** What in the live state can change the list: a download's status, the file being encoded,
 * the pipeline's last result. Percentages aren't in it: they come from the live state. */
function changeKey(state: State | undefined): string {
  if (!state) return ''
  const downloads = state.downloads.map((d) => `${d.id}:${d.status}`).join(',')
  const pipeline = state.pipeline
  return [downloads, pipeline?.state, pipeline?.current?.file, pipeline?.recent[0]?.at].join('|')
}

const stem = (file: string) => file.replace(/\.[^.]+$/, '')

/** Live progress over the listed one: the download's row, or the encode the pipeline reports. */
function percentOf(item: InProgress, state: State | undefined): number | null {
  if (item.download_id != null) {
    const row = state?.downloads.find((d) => d.id === item.download_id)
    if (row?.status === 'downloading') return row.percent
  }
  const current = state?.pipeline?.current
  if (item.stage === 'encoding' && current && stem(current.file) === item.name) return current.percent
  return item.percent ?? null
}

/** The videos on their way in, kept up to date: the queue's and the root's. */
function useInProgress() {
  const state = useLiveState()
  const { data: items = [] } = useQuery({
    queryKey: keys.inProgress(changeKey(state)),
    queryFn: endpoints.inProgress,
    placeholderData: keepPreviousData,
  })
  return { items, state }
}

/** How far the whole lot is: each video's percent, a queued or waiting one counting as 0. */
function overallPercent(items: InProgress[], state: State | undefined): number {
  if (!items.length) return 0
  return items.reduce((sum, item) => sum + (percentOf(item, state) ?? 0), 0) / items.length
}

/** A small ring for a percent, in the theme's colours. */
function ProgressRing({ percent }: { percent: number }) {
  const r = 7
  const length = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="stroke-muted" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        className="stroke-primary transition-[stroke-dashoffset]"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - Math.min(100, Math.max(0, percent)) / 100)}
      />
    </svg>
  )
}

/**
 * Videos on their way into the library (a download in the queue, or a file in the library's
 * root waiting for or in the pipeline's encode), as a button in the Library's header: "3 on the
 * way" with a ring for how far they are overall. It opens the list in a popover (a bottom drawer
 * on phones), so the videos themselves always start at the top of the page. Hidden when nothing
 * is on its way. The library itself only lists a video once the pipeline has filed it.
 */
export function OnTheWayButton() {
  const { items, state } = useInProgress()
  const phone = useIsPhone()
  const [open, setOpen] = useState(false)
  if (items.length === 0) return null
  const percent = overallPercent(items, state)
  const label = `${items.length} on the way in, ${Math.round(percent)}% overall`
  const trigger = (
    <Button type="button" variant="outline" size="sm" aria-label={label}>
      <ArrowDown data-icon="inline-start" />
      <span>
        {items.length}
        <span className="max-sm:hidden"> on the way</span>
      </span>
      <ProgressRing percent={percent} />
    </Button>
  )
  const list = <InProgressItems items={items} state={state} />
  const links = (
    <p className="text-muted-foreground text-xs">
      See{' '}
      <Link to="/downloads" className="text-foreground underline underline-offset-2" onClick={() => setOpen(false)}>
        Downloads
      </Link>{' '}
      and{' '}
      <Link to="/encoding" className="text-foreground underline underline-offset-2" onClick={() => setOpen(false)}>
        Encoding
      </Link>{' '}
      for more.
    </p>
  )
  if (phone)
    return (
      <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
        <DrawerTrigger render={trigger} />
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>On the way in</DrawerTitle>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {list}
            {links}
          </div>
        </DrawerContent>
      </Drawer>
    )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="end" className="flex max-h-[70vh] w-[28rem] max-w-[calc(100vw-2rem)] flex-col gap-3">
        <PopoverHeader>
          <PopoverTitle>On the way in</PopoverTitle>
        </PopoverHeader>
        <div className="min-h-0 overflow-y-auto">{list}</div>
        {links}
      </PopoverContent>
    </Popover>
  )
}

/** The list itself: each video's name, stage and live percent; long lists collapse. */
function InProgressItems({ items, state }: { items: InProgress[]; state: State | undefined }) {
  return (
    <CollapsibleList
      items={items}
      label="On the way in"
      filterText={(item) => item.name}
      render={(item) => {
        const percent = percentOf(item, state)
        return (
          <Item key={`${item.download_id ?? 'root'}-${item.name}`} variant="outline" size="sm" role="listitem">
            <ItemContent className="min-w-0 gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <ItemTitle className="min-w-0 font-mono break-words">{item.name}</ItemTitle>
                <Badge variant="secondary">{STAGE_TEXT[item.stage]}</Badge>
              </div>
              {percent !== null && <Progress value={percent} aria-label={`${item.name}: ${STAGE_TEXT[item.stage]}`} />}
            </ItemContent>
          </Item>
        )
      }}
    />
  )
}
